package com.kro.console.sample;

import static com.kro.console.cluster.K8s.at;
import static com.kro.console.cluster.K8s.child;
import static com.kro.console.cluster.K8s.copy;
import static com.kro.console.cluster.K8s.map;
import static com.kro.console.cluster.K8s.name;
import static com.kro.console.cluster.K8s.namespace;
import static com.kro.console.cluster.K8s.number;
import static com.kro.console.cluster.K8s.text;
import static com.kro.console.cluster.K8s.uid;

import com.kro.console.alert.Alert;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.support.ApiException;
import java.io.Closeable;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Predicate;

/**
 * A cluster that lives in memory. Workload changes start and stop pods the way the real controllers would, so scaling,
 * rollouts, draining and the checkout incident all behave as they do on a real cluster.
 */
final class SampleGateway implements ClusterGateway {
    /** Private notes on an object: usage, owner and what is wrong with it. Never sent out. */
    private static final String SIM = "_sim";
    private static final List<String> WORKLOADS = List.of("deployments", "statefulsets", "daemonsets");
    private static final String SUFFIX = "bcdfghjklmnpqrstvwxz2456789";
    private static final ScheduledExecutorService CLOCK = Executors.newScheduledThreadPool(2, Thread.ofPlatform().daemon().name("sample-", 0).factory());

    private final String id;
    private final String version;
    private final Map<String, List<Map<String, Object>>> db = new LinkedHashMap<>();
    private final List<ResourceKind> kinds = new ArrayList<>();
    private final Map<String, double[]> need = new HashMap<>();
    private final SampleMetrics metrics;
    private final List<Alert> alerts = new ArrayList<>();

    SampleGateway(Map<String, Object> definition, List<Map<String, Object>> kindData, Map<String, Object> objects, List<Map<String, Object>> alertData) {
        id = text(definition, "id");
        version = text(definition, "ver");
        for (Map<String, Object> k : kindData) {
            @SuppressWarnings("unchecked") List<String> verbs = (List<String>) k.get("verbs");
            kinds.add(new ResourceKind(text(k, "kind"), text(k, "plural"), text(k, "group"), text(k, "version"), K8s.flag(k, "namespaced"),
                    text(k, "category"), text(k, "shortName"), text(k, "permissionGroup"), text(k, "key"), verbs));
        }
        objects.forEach((key, value) -> db.put(key, new ArrayList<>(K8s.list(objects, key))));
        for (Map<String, Object> pod : db.get("pods")) {
            need.put(text(pod, SIM, "owner"), new double[] {number(pod, 40, SIM, "cpu"), number(pod, 120, SIM, "mem")});
        }
        alertData.forEach(a -> alerts.add(SampleAlerts.from(a)));
        Instant start = alerts.stream().filter(a -> a.rule().equals("KubePodCrashLooping")).findFirst().map(a -> a.since().minus(Duration.ofMinutes(2))).orElse(null);
        shape(!text(definition, "env").equals("prod"));
        metrics = new SampleMetrics(id, number(definition, 35, "cpu"), number(definition, 44, "mem"), number(definition, 240, "rps"), start);
    }

    /**
     * Gives the optimizer something to find: most teams request more than they use, one service of each test cluster is
     * forgotten, Argo CD manages payments, and old disks were left behind.
     */
    private void shape(boolean test) {
        Map<String, Map<String, Object>> resources = new HashMap<>();
        for (String key : WORKLOADS) {
            for (Map<String, Object> w : rows(key)) {
                Map<String, Object> container = K8s.list(w, "spec", "template", "spec", "containers").getFirst();
                boolean own = !namespace(w).startsWith("kube-");
                long luck = SampleMetrics.hash(namespace(w) + name(w));
                if (own && luck % 4 != 0 && !name(w).equals("checkout-api")) {
                    double cpu = K8s.cpu(at(container, "resources", "requests", "cpu")) * (2 + luck % 5);
                    double memory = K8s.memory(at(container, "resources", "requests", "memory")) * (1.5 + luck % 3 * .7);
                    Map<String, Object> requests = child(child(container, "resources"), "requests");
                    requests.put("cpu", Math.round(cpu / 50 + .5) * 50 + "m");
                    requests.put("memory", Math.round(memory / 64 + .5) * 64 + "Mi");
                    if (K8s.memory(at(container, "resources", "limits", "memory")) < K8s.memory(requests.get("memory"))) {
                        child(child(container, "resources"), "limits").put("memory", requests.get("memory"));
                    }
                }
                if (test && List.of("cart", "superset", "emi-scheduler").contains(name(w))) {
                    need.put(uid(w), new double[] {2, 60});
                }
                if (namespace(w).equals("payments")) {
                    child(child(w, "metadata"), "annotations").put("argocd.argoproj.io/tracking-id", "payments:apps/" + w.get("kind") + ":payments/" + name(w));
                }
                if (key.equals("statefulsets")) {
                    child(w, "spec").put("volumeClaimTemplates", new ArrayList<>(List.of(Map.of("metadata", Map.of("name", "data")))));
                }
                resources.put(uid(w), map(container, "resources"));
            }
        }
        for (Map<String, Object> n : rows("nodes")) {
            if (text(n, "metadata", "labels", "agentpool").equals("spot")) {
                child(child(n, "metadata"), "labels").put("kubernetes.azure.com/scalesetpriority", "spot");
            }
        }
        for (Map<String, Object> pod : rows("pods")) {
            String owner = text(pod, SIM, "owner");
            if (resources.containsKey(owner)) {
                K8s.list(pod, "spec", "containers").getFirst().put("resources", copy(resources.get(owner)));
                child(pod, SIM).put("cpu", (int) need.get(owner)[0]);
                child(pod, SIM).put("mem", (int) need.get(owner)[1]);
            }
        }
        // Not everything is behind the gateway: one worker reads from Kafka and one service has a load balancer of its own.
        row("deployments", "checkout", "order-worker").ifPresent(w -> K8s.list(w, "spec", "template", "spec", "containers").getFirst()
                .put("env", new ArrayList<>(List.of(new LinkedHashMap<>(Map.of("name", "KAFKA_BOOTSTRAP_SERVERS", "value", "kafka.streaming:9092")), new LinkedHashMap<>(Map.of("name", "KAFKA_GROUP_ID", "value", "order-worker"))))));
        for (Map<String, Object> o : db.getOrDefault("scaledobjects.keda.sh", List.of())) {
            if (name(o).equals("order-worker")) {
                child(o, "spec").put("triggers", new ArrayList<>(List.of(new LinkedHashMap<>(Map.of("type", "kafka", "metadata",
                        new LinkedHashMap<>(Map.of("bootstrapServers", "kafka.streaming:9092", "consumerGroup", "order-worker", "topic", "orders", "lagThreshold", "50")))))));
            }
        }
        row("services", "catalog", "image-resizer").ifPresent(s -> {
            child(s, "spec").put("type", "LoadBalancer");
            child(child(s, "metadata"), "annotations").put("external-dns.alpha.kubernetes.io/hostname", "images.example.com");
            child(s, "status").put("loadBalancer", new LinkedHashMap<>(Map.of("ingress", new ArrayList<>(List.of(new LinkedHashMap<>(Map.of("ip", "203.0.113.24")))))));
        });
        if (row("namespaces", "", "catalog").isPresent()) {
            rows("persistentvolumeclaims").add(claim("search-reindex-backup", "catalog", "512Gi"));
            rows("persistentvolumeclaims").add(claim("data-search-7", "catalog", "256Gi"));
        }
    }

    private static Map<String, Object> claim(String name, String ns, String size) {
        Map<String, Object> o = new LinkedHashMap<>();
        o.put("apiVersion", "v1");
        o.put("kind", "PersistentVolumeClaim");
        o.put("metadata", new LinkedHashMap<>(Map.of("name", name, "namespace", ns, "uid", UUID.randomUUID().toString(), "resourceVersion", nextVersion(), "creationTimestamp", Instant.now().minus(Duration.ofDays(94)).truncatedTo(ChronoUnit.SECONDS).toString())));
        o.put("spec", new LinkedHashMap<>(Map.of("accessModes", List.of("ReadWriteOnce"), "storageClassName", "managed-csi-premium", "resources", Map.of("requests", Map.of("storage", size)))));
        o.put("status", new LinkedHashMap<>(Map.of("phase", "Bound")));
        return o;
    }

    @Override
    public String version() {
        return version;
    }

    @Override
    public synchronized List<ResourceKind> kinds() {
        return List.copyOf(kinds);
    }

    private List<Map<String, Object>> rows(String key) {
        return db.computeIfAbsent(key, k -> new ArrayList<>());
    }

    private Optional<Map<String, Object>> row(String key, String ns, String name) {
        return rows(key).stream().filter(o -> name(o).equals(name) && namespace(o).equals(ns == null ? "" : ns)).findFirst();
    }

    private Map<String, Object> require(ResourceKind kind, String ns, String name) {
        return row(kind.key(), ns, name).orElseThrow(() -> ApiException.notFound(kind.plural() + " \"" + name + "\" not found"));
    }

    private static Map<String, Object> outgoing(Map<String, Object> o) {
        Map<String, Object> copy = copy(o);
        copy.remove(SIM);
        return copy;
    }

    @Override
    public synchronized List<Map<String, Object>> list(ResourceKind kind) {
        return rows(kind.key()).stream().map(SampleGateway::outgoing).toList();
    }

    @Override
    public synchronized Optional<Map<String, Object>> get(ResourceKind kind, String ns, String name) {
        return row(kind.key(), ns, name).map(SampleGateway::outgoing);
    }

    // ---- changes ----

    @Override
    public synchronized Map<String, Object> create(ResourceKind kind, Map<String, Object> object, boolean dryRun) {
        Map<String, Object> o = copy(object);
        validate(kind, o);
        if (row(kind.key(), namespace(o), name(o)).isPresent()) {
            throw ApiException.conflict(kind.plural() + " \"" + name(o) + "\" already exists");
        }
        if (dryRun) {
            return o;
        }
        Map<String, Object> meta = child(o, "metadata");
        meta.put("uid", UUID.randomUUID().toString());
        meta.put("creationTimestamp", now());
        meta.put("resourceVersion", nextVersion());
        o.remove("status");
        rows(kind.key()).addFirst(o);
        if (kind.workload()) {
            if (kind.is("Deployment")) {
                newReplicaSet(o);
            }
            reconcile(o, false);
            event("Normal", "ScalingReplicaSet", o, "Scaled up " + name(o) + " to " + number(o, 1, "spec", "replicas"));
        }
        switch (kind.kind()) {
            case "Namespace" -> child(o, "status").put("phase", "Active");
            case "Service" -> child(o, "spec").putIfAbsent("clusterIP", "10.0." + SampleMetrics.hash(name(o)) % 250 + ".41");
            case "PersistentVolumeClaim" -> {
                child(o, "status").put("phase", "Pending");
                later(2500, () -> child(o, "status").put("phase", "Bound"));
            }
            case "Job" -> finishJob(o);
            case "Pod" -> {
                child(o, "spec").put("nodeName", name(rows("nodes").getFirst()));
                o.put(SIM, new LinkedHashMap<>(Map.of("cpu", 30, "mem", 90)));
                o.put("status", new LinkedHashMap<>(Map.of("phase", "Pending")));
                later(1500, () -> settle(o));
            }
            case "CustomResourceDefinition" -> addKind(o);
            default -> { }
        }
        return outgoing(o);
    }

    @Override
    public synchronized Map<String, Object> replace(ResourceKind kind, Map<String, Object> object, boolean dryRun) {
        Map<String, Object> next = copy(object);
        validate(kind, next);
        Map<String, Object> o = require(kind, namespace(next), name(next));
        String seen = text(next, "metadata", "resourceVersion");
        if (!seen.isEmpty() && !seen.equals(text(o, "metadata", "resourceVersion"))) {
            throw ApiException.conflict("Someone changed " + name(o) + " after you opened it. Reload it and apply your edit again.");
        }
        if (dryRun) {
            return next;
        }
        boolean roll = kind.workload() && !java.util.Objects.equals(at(o, "spec", "template"), at(next, "spec", "template"));
        Map<String, Object> meta = child(next, "metadata");
        for (String field : List.of("uid", "creationTimestamp")) {
            meta.put(field, at(o, "metadata", field));
        }
        meta.put("resourceVersion", nextVersion());
        if (o.containsKey("status")) {
            next.put("status", o.get("status"));
        }
        if (o.containsKey(SIM)) {
            next.put(SIM, o.get(SIM));
        }
        o.clear();
        o.putAll(next);
        if (kind.workload()) {
            reconcile(o, roll);
        } else if (kind.is("ReplicaSet")) {
            rows("deployments").stream().filter(d -> uid(d).equals(text(o, "metadata", "ownerReferences", 0, "uid"))).findFirst().ifPresent(d -> {
                child(d, "spec").put("replicas", number(o, 1, "spec", "replicas"));
                reconcile(d, false);
            });
        }
        return outgoing(o);
    }

    @Override
    public synchronized int count(ResourceKind kind) {
        return rows(kind.key()).size();
    }

    private void validate(ResourceKind kind, Map<String, Object> o) {
        if (!name(o).matches("[a-z0-9]([-a-z0-9.:]*[a-z0-9])?")) {
            throw ApiException.badRequest("metadata.name must be lowercase letters, digits, \"-\" or \".\"");
        }
        if (kind.namespaced()) {
            child(o, "metadata").putIfAbsent("namespace", "default");
            if (row("namespaces", "", namespace(o)).isEmpty()) {
                throw ApiException.badRequest("Namespace \"" + namespace(o) + "\" does not exist");
            }
        }
        if (kind.workload()) {
            List<Map<String, Object>> containers = K8s.list(o, "spec", "template", "spec", "containers");
            if (containers.isEmpty()) {
                throw ApiException.badRequest("spec.template.spec.containers needs at least one container");
            }
            for (Map<String, Object> c : containers) {
                if (text(c, "name").isEmpty() || text(c, "image").isEmpty()) {
                    throw ApiException.badRequest("Every container needs a name and an image");
                }
                String limit = text(c, "resources", "limits", "memory");
                if (!limit.isEmpty() && !limit.matches("\\d+(\\.\\d+)?(Ki|Mi|Gi|k|M|G)?")) {
                    throw ApiException.badRequest("\"" + limit + "\" is not a valid memory quantity");
                }
            }
            Object replicas = at(o, "spec", "replicas");
            if (replicas != null && (!(replicas instanceof Integer n) || n < 0 || n > 100)) {
                throw ApiException.badRequest("spec.replicas must be a whole number from 0 to 100");
            }
            if (map(o, "spec", "template", "metadata", "labels").isEmpty()) {
                child(child(child(o, "spec"), "template"), "metadata").put("labels", new LinkedHashMap<>(Map.of("app", name(o))));
            }
        }
        if (kind.is("CustomResourceDefinition")) {
            String expected = text(o, "spec", "names", "plural") + "." + text(o, "spec", "group");
            if (text(o, "spec", "names", "kind").isEmpty() || text(o, "spec", "versions", 0, "name").isEmpty() || !name(o).equals(expected)) {
                throw ApiException.badRequest("A CRD needs a group, a kind, one version, and the name \"" + expected + "\"");
            }
        }
    }

    @Override
    public synchronized void delete(ResourceKind kind, String ns, String name) {
        Map<String, Object> o = require(kind, ns, name);
        if (kind.is("Pod")) {
            Optional<Map<String, Object>> owner = ownerOf(o);
            removePod(o, 1500);
            owner.ifPresent(w -> startPod(w, w.get("kind").equals("StatefulSet") ? name : null, w.get("kind").equals("DaemonSet") ? text(o, "spec", "nodeName") : null));
            return;
        }
        if (kind.workload()) {
            podsOf(o).forEach(p -> removePod(p, 1500));
            drop("replicasets", ownedBy(o));
        } else if (kind.is("CronJob")) {
            drop("jobs", ownedBy(o));
        } else if (kind.is("Namespace")) {
            child(o, "metadata").put("deletionTimestamp", now());
            child(o, "status").put("phase", "Terminating");
            later(2200, () -> {
                db.keySet().forEach(key -> drop(key, x -> namespace(x).equals(name)));
                drop("namespaces", x -> x == o);
            });
            return;
        } else if (kind.is("CustomResourceDefinition")) {
            kinds.removeIf(k -> k.key().equals(name));
            db.remove(name);
        }
        drop(kind.key(), x -> x == o);
    }

    private void addKind(Map<String, Object> crd) {
        ResourceKind added = ResourceKind.discovered(text(crd, "spec", "names", "kind"), text(crd, "spec", "names", "plural"), text(crd, "spec", "group"),
                text(crd, "spec", "versions", 0, "name"), !text(crd, "spec", "scope").equals("Cluster"), text(crd, "spec", "names", "shortNames", 0),
                List.of("get", "list", "watch", "create", "update", "patch", "delete"));
        kinds.removeIf(k -> k.key().equals(added.key()));
        kinds.add(added);
    }

    @Override
    public synchronized Map<String, Object> edit(ResourceKind kind, String ns, String name, Consumer<Map<String, Object>> change) {
        Map<String, Object> o = outgoing(require(kind, ns, name));
        change.accept(o);
        return replace(kind, o, false);
    }

    @Override
    public synchronized void drain(String node) {
        cordon(node, true);
        int delay = 0;
        for (Map<String, Object> pod : List.copyOf(rows("pods"))) {
            if (!text(pod, "spec", "nodeName").equals(node) || text(pod, "metadata", "ownerReferences", 0, "kind").equals("DaemonSet")) {
                continue;
            }
            later(delay += 250, () -> {
                Optional<Map<String, Object>> owner = ownerOf(pod);
                removePod(pod, 1500);
                owner.ifPresent(w -> startPod(w, w.get("kind").equals("StatefulSet") ? name(pod) : null, null));
            });
        }
    }

    @Override
    public synchronized void trigger(String ns, String cronJob) {
        Map<String, Object> cron = require(builtIn("cronjobs"), ns, cronJob);
        Map<String, Object> job = new LinkedHashMap<>();
        job.put("apiVersion", "batch/v1");
        job.put("kind", "Job");
        job.put("metadata", new LinkedHashMap<>(Map.of("name", cronJob + "-manual-" + suffix(5), "namespace", ns, "uid", UUID.randomUUID().toString(),
                "creationTimestamp", now(), "ownerReferences", new ArrayList<>(List.of(reference(cron, "batch/v1", "CronJob"))))));
        job.put("spec", new LinkedHashMap<>(Map.of("completions", 1, "parallelism", 1, "template", copy(map(cron, "spec", "jobTemplate", "spec", "template")))));
        rows("jobs").addFirst(job);
        child(cron, "status").put("lastScheduleTime", now());
        finishJob(job);
    }

    private void finishJob(Map<String, Object> job) {
        job.put("status", new LinkedHashMap<>(Map.of("active", 1, "startTime", now())));
        later(6000, () -> {
            Map<String, Object> status = child(job, "status");
            status.remove("active");
            status.put("succeeded", 1);
            status.put("completionTime", now());
        });
    }

    // ---- controllers ----

    private void reconcile(Map<String, Object> w, boolean roll) {
        List<Map<String, Object>> current = podsOf(w).stream().filter(p -> at(p, "metadata", "deletionTimestamp") == null && !K8s.flag(p, SIM, "retiring")).toList();
        boolean stateful = w.get("kind").equals("StatefulSet");
        int want = w.get("kind").equals("DaemonSet") ? rows("nodes").size() : number(w, 1, "spec", "replicas");
        if (roll) {
            event("Normal", "ScalingReplicaSet", w, "Rolling out new pods for " + name(w));
            if (w.get("kind").equals("Deployment")) {
                newReplicaSet(w);
                for (int i = 0; i < want; i++) {
                    startPod(w, null, null);
                }
                for (int i = 0; i < current.size(); i++) {
                    Map<String, Object> old = current.get(i);
                    child(old, SIM).put("retiring", true); // a second roll or a scale must not count on it
                    later(1500 + i * 450L, () -> removePod(old, 1500));
                }
            } else {
                for (int i = 0; i < current.size(); i++) {
                    Map<String, Object> old = current.get(i);
                    later(i * 500L, () -> {
                        if (at(old, "metadata", "deletionTimestamp") != null) {
                            return; // already replaced by an earlier roll
                        }
                        removePod(old, 900);
                        ownerOf(old).ifPresent(latest -> startPod(latest, stateful ? name(old) : null, text(old, "spec", "nodeName")));
                    });
                }
            }
        } else if (current.size() < want) {
            for (int i = current.size(); i < want; i++) {
                startPod(w, stateful ? name(w) + "-" + i : null, null);
            }
        } else {
            current.stream().sorted((a, b) -> name(a).compareTo(name(b))).skip(want).forEach(p -> removePod(p, 1500));
        }
        syncStatus(w);
    }

    private static final String REVISION = "deployment.kubernetes.io/revision";

    private static int revision(Map<String, Object> o) {
        String n = text(o, "metadata", "annotations", REVISION);
        return n == null || n.isEmpty() ? 0 : Integer.parseInt(n);
    }

    private void newReplicaSet(Map<String, Object> d) {
        String hash = suffix(9);
        child(d, SIM).put("hash", hash);
        Map<String, Object> rs = new LinkedHashMap<>();
        rs.put("apiVersion", "apps/v1");
        rs.put("kind", "ReplicaSet");
        rs.put("metadata", new LinkedHashMap<>(Map.of("name", name(d) + "-" + hash, "namespace", namespace(d), "uid", UUID.randomUUID().toString(), "creationTimestamp", now(),
                "labels", new LinkedHashMap<>(Map.of("app", name(d), "pod-template-hash", hash)), "ownerReferences", new ArrayList<>(List.of(reference(d, "apps/v1", "Deployment"))))));
        rs.put("spec", new LinkedHashMap<>(Map.of("replicas", number(d, 1, "spec", "replicas"), "template", copy(map(d, "spec", "template")))));
        rs.put("status", new LinkedHashMap<>());
        String revision = String.valueOf(1 + rows("replicasets").stream().filter(ownedBy(d)).mapToInt(SampleGateway::revision).max().orElse(0));
        child(child(rs, "metadata"), "annotations").put(REVISION, revision);
        child(child(d, "metadata"), "annotations").put(REVISION, revision);
        rows("replicasets").addFirst(rs);
    }

    private void startPod(Map<String, Object> w, String fixedName, String node) {
        double[] use = need.getOrDefault(uid(w), new double[] {40, 120});
        Map<String, Object> template = copy(map(w, "spec", "template"));
        Map<String, Object> spec = child(template, "spec");
        String hash = text(w, SIM, "hash");
        boolean deployment = w.get("kind").equals("Deployment");
        String podName = fixedName != null ? fixedName : name(w) + "-" + (deployment ? hash + "-" : "") + suffix(5);
        List<Map<String, Object>> nodes = rows("nodes").stream().filter(n -> K8s.ready(n) && !K8s.flag(n, "spec", "unschedulable")).toList();
        spec.put("nodeName", node != null ? node : nodes.isEmpty() ? "" : name(nodes.get(ThreadLocalRandom.current().nextInt(nodes.size()))));
        String image = text(spec, "containers", 0, "image");
        double limit = K8s.memoryLimit(Map.of("spec", spec));

        Map<String, Object> labels = new LinkedHashMap<>(map(template, "metadata", "labels"));
        Map<String, Object> owner = deployment ? reference(row("replicasets", namespace(w), name(w) + "-" + hash).orElse(w), "apps/v1", "ReplicaSet") : reference(w, "apps/v1", text(w, "kind"));
        if (deployment) {
            labels.put("pod-template-hash", hash);
        }
        Map<String, Object> pod = new LinkedHashMap<>();
        pod.put("apiVersion", "v1");
        pod.put("kind", "Pod");
        pod.put("metadata", new LinkedHashMap<>(Map.of("name", podName, "namespace", namespace(w), "uid", UUID.randomUUID().toString(), "creationTimestamp", now(),
                "labels", labels, "ownerReferences", new ArrayList<>(List.of(owner)))));
        pod.put("spec", spec);
        pod.put("status", new LinkedHashMap<>(Map.of("phase", "Pending", "containerStatuses", new ArrayList<>(List.of(containerStatus(spec, false, 0,
                Map.of("waiting", Map.of("reason", "ContainerCreating"))))))));
        pod.put(SIM, new LinkedHashMap<>(Map.of("owner", uid(w), "cpu", (int) use[0], "mem", (int) use[1], "oom", limit > 0 && limit < use[1], "badimg", image.matches(".*:(1\\.7\\.0-rc|broken|bad.*)"))));
        rows("pods").addFirst(pod);
        event("Normal", "Scheduled", pod, "Successfully assigned " + namespace(pod) + "/" + podName + " to " + text(spec, "nodeName"));
        later(1300 + ThreadLocalRandom.current().nextInt(1200), () -> {
            settle(pod);
            ownerOf(pod).ifPresent(latest -> {
                syncStatus(latest);
                checkIncident(latest);
            });
        });
    }

    private void settle(Map<String, Object> pod) {
        Map<String, Object> spec = map(pod, "spec");
        Map<String, Object> status = child(pod, "status");
        status.put("podIP", "10.244." + ThreadLocalRandom.current().nextInt(30) + "." + ThreadLocalRandom.current().nextInt(2, 250));
        if (K8s.flag(pod, SIM, "badimg")) {
            String image = text(spec, "containers", 0, "image");
            status.put("containerStatuses", new ArrayList<>(List.of(containerStatus(spec, false, 0, Map.of("waiting", Map.of("reason", "ImagePullBackOff", "message", "Back-off pulling image \"" + image + "\": not found"))))));
            event("Warning", "Failed", pod, "Failed to pull image \"" + image + "\"");
            return;
        }
        status.put("phase", "Running");
        status.put("startTime", now());
        if (K8s.flag(pod, SIM, "oom")) {
            Map<String, Object> state = containerStatus(spec, false, 1, Map.of("waiting", Map.of("reason", "CrashLoopBackOff", "message", "back-off restarting failed container")));
            state.put("lastState", Map.of("terminated", Map.of("reason", "OOMKilled", "exitCode", 137)));
            status.put("containerStatuses", new ArrayList<>(List.of(state)));
            event("Warning", "OOMKilled", pod, "Container exceeded its memory limit");
            return;
        }
        status.put("containerStatuses", new ArrayList<>(List.of(containerStatus(spec, true, 0, Map.of("running", Map.of("startedAt", now()))))));
        event("Normal", "Started", pod, "Started container " + text(spec, "containers", 0, "name"));
    }

    private static Map<String, Object> containerStatus(Map<String, Object> spec, boolean ready, int restarts, Map<String, Object> state) {
        return new LinkedHashMap<>(Map.of("name", text(spec, "containers", 0, "name"), "image", text(spec, "containers", 0, "image"), "ready", ready, "restartCount", restarts, "state", state));
    }

    private void removePod(Map<String, Object> pod, long delay) {
        if (at(pod, "metadata", "deletionTimestamp") != null) {
            return;
        }
        child(pod, "metadata").put("deletionTimestamp", now());
        later(delay, () -> {
            drop("pods", p -> p == pod);
            ownerOf(pod).ifPresent(w -> {
                syncStatus(w);
                checkIncident(w);
            });
        });
    }

    private void syncStatus(Map<String, Object> w) {
        List<Map<String, Object>> pods = podsOf(w).stream().filter(p -> at(p, "metadata", "deletionTimestamp") == null).toList();
        int ready = (int) pods.stream().filter(p -> K8s.flag(p, "status", "containerStatuses", 0, "ready")).count();
        Map<String, Object> status = child(w, "status");
        if (w.get("kind").equals("DaemonSet")) {
            status.put("desiredNumberScheduled", rows("nodes").size());
            status.put("currentNumberScheduled", pods.size());
            status.put("numberReady", ready);
            return;
        }
        status.put("replicas", pods.size());
        status.put("readyReplicas", ready);
        status.put("availableReplicas", ready);
        if (w.get("kind").equals("Deployment")) {
            rows("replicasets").stream().filter(ownedBy(w)).forEach(rs -> {
                boolean current = text(rs, "metadata", "labels", "pod-template-hash").equals(text(w, SIM, "hash"));
                child(rs, "spec").put("replicas", current ? number(w, 1, "spec", "replicas") : 0);
                rs.put("status", new LinkedHashMap<>(Map.of("replicas", current ? pods.size() : 0, "readyReplicas", current ? ready : 0)));
            });
        }
    }

    /** Alerts about a workload resolve once all of its pods are ready. */
    private void checkIncident(Map<String, Object> w) {
        int want = K8s.desired(w);
        boolean healthy = want > 0 && K8s.readyReplicas(w) >= want
                && podsOf(w).stream().allMatch(p -> at(p, "metadata", "deletionTimestamp") != null || K8s.podTone(p) == K8s.Tone.ok);
        if (!healthy) {
            return;
        }
        for (int i = 0; i < alerts.size(); i++) {
            Alert a = alerts.get(i);
            boolean about = a.target().size() == 3 && a.target().get(2).equals(name(w))
                    || a.rule().equals("HighErrorRate") && name(w).equals("checkout-api");
            if (a.open() && about) {
                alerts.set(i, a.resolved(Instant.now()));
            }
        }
        if (name(w).equals("checkout-api") && metrics.incidentOpen()) {
            metrics.endIncident();
            row("applications.argoproj.io", "argocd", "checkout").ifPresent(app -> child(child(app, "status"), "health").put("status", "Healthy"));
        }
    }

    private List<Map<String, Object>> podsOf(Map<String, Object> w) {
        return rows("pods").stream().filter(p -> text(p, SIM, "owner").equals(uid(w))).toList();
    }

    private Optional<Map<String, Object>> ownerOf(Map<String, Object> pod) {
        String owner = text(pod, SIM, "owner");
        return WORKLOADS.stream().flatMap(k -> rows(k).stream()).filter(w -> uid(w).equals(owner)).findFirst();
    }

    private static Predicate<Map<String, Object>> ownedBy(Map<String, Object> owner) {
        return o -> text(o, "metadata", "ownerReferences", 0, "uid").equals(uid(owner));
    }

    private static Map<String, Object> reference(Map<String, Object> owner, String apiVersion, String kind) {
        return new LinkedHashMap<>(Map.of("apiVersion", apiVersion, "kind", kind, "name", name(owner), "uid", uid(owner), "controller", true));
    }

    private void event(String type, String reason, Map<String, Object> about, String message) {
        String ns = namespace(about).isEmpty() ? "default" : namespace(about);
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("apiVersion", "v1");
        e.put("kind", "Event");
        e.put("metadata", new LinkedHashMap<>(Map.of("name", name(about) + "." + UUID.randomUUID().toString().substring(0, 12), "namespace", ns, "creationTimestamp", now())));
        e.put("type", type);
        e.put("reason", reason);
        e.put("message", message);
        e.put("count", 1);
        e.put("involvedObject", new LinkedHashMap<>(Map.of("kind", text(about, "kind"), "name", name(about), "namespace", ns)));
        e.put("lastTimestamp", now());
        List<Map<String, Object>> events = rows("events");
        events.addFirst(e);
        while (events.size() > 500) {
            events.removeLast();
        }
    }

    private void drop(String key, Predicate<Map<String, Object>> which) {
        rows(key).removeIf(which);
    }

    private void later(long millis, Runnable work) {
        CLOCK.schedule(() -> {
            synchronized (this) {
                work.run();
            }
        }, millis, TimeUnit.MILLISECONDS);
    }

    private static String now() {
        return Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
    }

    private static String nextVersion() {
        return String.valueOf(System.nanoTime() / 1000);
    }

    private static String suffix(int length) {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < length; i++) {
            s.append(SUFFIX.charAt(ThreadLocalRandom.current().nextInt(SUFFIX.length())));
        }
        return s.toString();
    }

    // ---- logs and shell ----

    @Override
    public Closeable logs(LogRequest request, Consumer<String> line, Runnable done) {
        Map<String, Object> pod;
        synchronized (this) {
            pod = copy(require(builtIn("pods"), request.namespace(), request.pod()));
        }
        if (request.since() != null) {
            long now = System.currentTimeMillis();
            long step = 1300;
            for (long t = Math.max(now - 60_000, request.since().toEpochMilli()) / step * step + step; t <= now && K8s.podTone(pod) == K8s.Tone.ok; t += step) {
                line.accept(SampleLogs.line(pod, t));
            }
            done.run();
            return () -> { };
        }
        SampleLogs.history(pod, request.tail(), request.previous()).forEach(line);
        if (!request.follow() || request.previous() || K8s.podTone(pod) != K8s.Tone.ok) {
            done.run();
            return () -> { };
        }
        ScheduledFuture<?> ticking = CLOCK.scheduleWithFixedDelay(() -> line.accept(SampleLogs.line(pod, System.currentTimeMillis())), 900, 1300, TimeUnit.MILLISECONDS);
        return () -> ticking.cancel(false);
    }

    @Override
    public Shell shell(String ns, String pod, String container, Consumer<byte[]> output, Runnable closed) {
        synchronized (this) {
            require(builtIn("pods"), ns, pod);
        }
        return new SampleShell(pod, output, closed);
    }

    // ---- metrics ----

    private double podValue(Map<String, Object> pod, String metric, long t) {
        String waiting = K8s.waitingReason(pod);
        if (metric.equals("mem") && waiting.equals("CrashLoopBackOff")) {
            return 40 + 216 * ((t / 9e4 + SampleMetrics.hash(name(pod)) % 9 / 9d) % 1);
        }
        if (!waiting.isEmpty() || at(pod, "metadata", "deletionTimestamp") != null || !text(pod, "status", "phase").equals("Running")) {
            return 0;
        }
        return Math.max(1, number(pod, 40, SIM, metric) * (1 + SampleMetrics.wave(name(pod) + metric, t, metric.equals("cpu") ? .4 : .08)));
    }

    @Override
    public synchronized Map<String, Map<String, Usage>> containerUsage() {
        Map<String, Usage> pods = podUsage();
        Map<String, Map<String, Usage>> out = new HashMap<>();
        rows("pods").forEach(p -> out.put(namespace(p) + "/" + name(p), Map.of(text(p, "spec", "containers", 0, "name"), pods.get(namespace(p) + "/" + name(p)))));
        return out;
    }

    private static double nodeValue(Map<String, Object> node, String metric, long t) {
        String key = name(node) + metric;
        return K8s.ready(node) ? Math.clamp(24 + SampleMetrics.hash(key) % 55 + SampleMetrics.wave(key, t, 9), 4, 97) : 0;
    }

    @Override
    public synchronized Map<String, Usage> podUsage() {
        long t = System.currentTimeMillis();
        Map<String, Usage> out = new HashMap<>();
        rows("pods").forEach(p -> out.put(namespace(p) + "/" + name(p), new Usage(podValue(p, "cpu", t), podValue(p, "mem", t))));
        return out;
    }

    @Override
    public synchronized Map<String, Usage> nodeUsage() {
        long t = System.currentTimeMillis();
        Map<String, Usage> out = new HashMap<>();
        rows("nodes").forEach(n -> out.put(name(n), new Usage(nodeValue(n, "cpu", t), nodeValue(n, "mem", t))));
        return out;
    }

    @Override
    public List<double[]> series(String metric, Duration range, int points) {
        if (id.equals("aks-data-dev") && List.of("rps", "err", "p95").contains(metric)) {
            return List.of(); // nobody measures requests there
        }
        return sample(range, points, t -> metrics.value(metric, t));
    }

    @Override
    public synchronized List<double[]> objectSeries(boolean node, String ns, List<String> names, String metric, Duration range, int points) {
        List<Map<String, Object>> about = rows(node ? "nodes" : "pods").stream().filter(o -> names.contains(name(o)) && (node || namespace(o).equals(ns))).toList();
        return sample(range, points, t -> about.stream().mapToDouble(o -> node ? nodeValue(o, metric, t) : podValue(o, metric, t)).sum());
    }

    /** The payments team runs Istio and checkout measures itself. For the others only the network is known, as in most real clusters. */
    @Override
    public synchronized Traffic traffic(String ns, String workload, List<String> pods, String group, Duration range, int points) {
        String key = id + ns + workload;
        double size = 20 + SampleMetrics.hash(key) % 400;
        java.util.function.BiFunction<String, Double, List<double[]>> wave = (metric, base) -> sample(range, points, t -> Math.max(0, base * (1 + SampleMetrics.wave(key + metric, t, .35))));
        Map<String, List<double[]>> series = new LinkedHashMap<>();
        series.put("netIn", wave.apply("in", size * 3));
        series.put("netOut", wave.apply("out", size * 5));
        if (workload.equals("order-worker")) {
            series.put("messages", wave.apply("messages", size));
            series.put("lag", wave.apply("lag", size * 1.5));
            return new Traffic(true, null, series);
        }
        String source = ns.equals("payments") ? "Istio" : List.of("checkout-api", "cart").contains(workload) ? "Spring Boot" : null;
        if (source != null) {
            boolean broken = workload.equals("checkout-api") && metrics.incidentOpen();
            series.put("rps", wave.apply("rps", broken ? size / 10 : size));
            series.put("err", wave.apply("err", broken ? 60 : .3));
            series.put("p95", wave.apply("p95", 40 + size / 3));
        }
        return new Traffic(true, source, series);
    }

    private static List<double[]> sample(Duration range, int points, java.util.function.LongToDoubleFunction f) {
        long end = System.currentTimeMillis();
        List<double[]> out = new ArrayList<>(points);
        for (int i = 0; i < points; i++) {
            long t = end - range.toMillis() + range.toMillis() * i / (points - 1);
            out.add(new double[] {t, f.applyAsDouble(t)});
        }
        return out;
    }

    @Override
    public synchronized List<Alert> alerts() {
        return List.copyOf(alerts);
    }

    @Override
    public List<Double> availability() {
        List<Double> out = new ArrayList<>();
        for (int day = 0; day < 29; day++) {
            long h = SampleMetrics.hash(id + "d" + day) % 100;
            out.add(h < 2 ? 98.9 : h < 8 ? 99.62 : 100);
        }
        out.add(alerts().stream().anyMatch(a -> a.rule().equals("HighErrorRate")) ? 97.42 : 100);
        return out;
    }
}
