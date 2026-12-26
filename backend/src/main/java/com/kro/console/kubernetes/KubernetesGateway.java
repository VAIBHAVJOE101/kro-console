package com.kro.console.kubernetes;

import static com.kro.console.cluster.K8s.child;
import static com.kro.console.cluster.K8s.name;
import static com.kro.console.cluster.K8s.namespace;
import static com.kro.console.cluster.K8s.text;

import com.kro.console.alert.Alert;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.support.Json;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.KubernetesClientException;
import io.fabric8.kubernetes.client.dsl.ExecListener;
import io.fabric8.kubernetes.client.dsl.ExecWatch;
import io.fabric8.kubernetes.client.dsl.LogWatch;
import java.io.BufferedReader;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** A real cluster. Objects travel as plain JSON, so every kind the API server knows works, custom resources included. */
public final class KubernetesGateway implements ClusterGateway {
    private static final Duration LISTS = Duration.ofSeconds(4);
    private static final Duration DISCOVERY = Duration.ofMinutes(1);

    private final String id;
    private final KubernetesClient client;
    private final Prometheus prometheus;
    private final Supplier<Map<String, String>> queries;
    private final Map<String, Cached> cache = new ConcurrentHashMap<>();

    public KubernetesGateway(String id, KubernetesClient client, String prometheusUrl, Supplier<Map<String, String>> queries) {
        this.id = id;
        this.client = client;
        this.prometheus = prometheusUrl == null || prometheusUrl.isBlank() ? null : new Prometheus(prometheusUrl);
        this.queries = queries;
    }

    private record Cached(Instant until, Object value) {}

    /** Several people poll the same lists, so one answer is shared for a few seconds. */
    @SuppressWarnings("unchecked")
    private <T> T cached(String key, Duration ttl, Supplier<T> load) {
        return (T) cache.compute(key, (k, old) -> old != null && Instant.now().isBefore(old.until) ? old : new Cached(Instant.now().plus(ttl), load.get())).value;
    }

    private Map<String, Object> call(String method, String path, Object body) {
        String answer = client.raw(path, method, body == null ? null : Json.write(body));
        return answer == null || answer.isBlank() ? Map.of() : Json.readMap(answer);
    }

    private Map<String, Object> change(String method, String path, Object body) {
        try {
            return call(method, path, body);
        } finally {
            cache.keySet().removeIf(k -> k.startsWith("list "));
        }
    }

    /** Asks the API server whether the account this connection uses may do something in every namespace. */
    boolean allowed(String verb, String group, String resource, String subresource) {
        Map<String, Object> review = Map.of("apiVersion", "authorization.k8s.io/v1", "kind", "SelfSubjectAccessReview", "spec",
                Map.of("resourceAttributes", Map.of("verb", verb, "group", group, "resource", resource, "subresource", subresource)));
        return K8s.flag(call("POST", "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews", review), "status", "allowed");
    }

    @Override
    public String version() {
        return cached("version", DISCOVERY, () -> text(call("GET", "/version", null), "gitVersion").replaceFirst("^v", ""));
    }

    @Override
    public List<ResourceKind> kinds() {
        return cached("kinds", DISCOVERY, this::discover);
    }

    private List<ResourceKind> discover() {
        List<String[]> versions = new ArrayList<>();
        versions.add(new String[] {"", "v1"});
        for (Map<String, Object> g : K8s.list(call("GET", "/apis", null), "groups")) {
            versions.add(new String[] {text(g, "name"), text(g, "preferredVersion", "version")});
        }
        Map<String, ResourceKind> found = new LinkedHashMap<>();
        for (String[] v : versions) {
            Map<String, Object> resources;
            try {
                resources = call("GET", v[0].isEmpty() ? "/api/v1" : "/apis/" + v[0] + "/" + v[1], null);
            } catch (KubernetesClientException unavailable) {
                continue; // an aggregated API that is down must not hide the others
            }
            for (Map<String, Object> r : K8s.list(resources, "resources")) {
                @SuppressWarnings("unchecked") List<String> verbs = r.get("verbs") instanceof List<?> l ? (List<String>) l : List.of();
                if (text(r, "name").contains("/") || !verbs.contains("list") || v[0].equals("metrics.k8s.io") || v[0].equals("events.k8s.io")) {
                    continue;
                }
                ResourceKind k = ResourceKind.discovered(text(r, "kind"), text(r, "name"), v[0], v[1], K8s.flag(r, "namespaced"), text(r, "shortNames", 0), verbs);
                found.putIfAbsent(k.key(), k);
            }
        }
        return List.copyOf(found.values());
    }

    @Override
    public List<Map<String, Object>> list(ResourceKind kind) {
        return cached("list " + kind.key(), LISTS, () -> {
            List<Map<String, Object>> items = K8s.list(call("GET", kind.path(null, null), null), "items");
            for (Map<String, Object> o : items) { // lists leave these out of each item
                o.put("apiVersion", kind.apiVersion());
                o.put("kind", kind.kind());
                child(o, "metadata").remove("managedFields");
            }
            return items;
        });
    }

    /** Asks for one object and lets the server say how many are left. */
    @Override
    public int count(ResourceKind kind) {
        return cached("count " + kind.key(), Duration.ofSeconds(60), () -> {
            Map<String, Object> page = call("GET", kind.path(null, null) + "?limit=1", null);
            return K8s.list(page, "items").size() + K8s.number(page, 0, "metadata", "remainingItemCount");
        });
    }

    @Override
    public Optional<Map<String, Object>> get(ResourceKind kind, String ns, String name) {
        try {
            Map<String, Object> o = call("GET", kind.path(ns, name), null);
            child(o, "metadata").remove("managedFields");
            return Optional.of(o);
        } catch (KubernetesClientException e) {
            if (e.getCode() == 404) {
                return Optional.empty();
            }
            throw e;
        }
    }

    @Override
    public Map<String, Object> create(ResourceKind kind, Map<String, Object> o, boolean dryRun) {
        return change("POST", kind.path(namespace(o), null) + (dryRun ? "?dryRun=All" : ""), o);
    }

    /** The object carries the resourceVersion it was read with, so the API server rejects an edit based on old data. */
    @Override
    public Map<String, Object> replace(ResourceKind kind, Map<String, Object> o, boolean dryRun) {
        return change("PUT", kind.path(namespace(o), name(o)) + (dryRun ? "?dryRun=All" : ""), o);
    }

    @Override
    public void delete(ResourceKind kind, String ns, String name) {
        change("DELETE", kind.path(ns, name), Map.of("kind", "DeleteOptions", "apiVersion", "v1", "propagationPolicy", "Background"));
    }

    @Override
    public Map<String, Object> edit(ResourceKind kind, String ns, String name, Consumer<Map<String, Object>> edit) {
        for (int attempt = 1; ; attempt++) {
            Map<String, Object> o = call("GET", kind.path(ns, name), null);
            edit.accept(o);
            try {
                return replace(kind, o, false);
            } catch (KubernetesClientException e) {
                if (e.getCode() != 409 || attempt == 4) {
                    throw e;
                }
            }
        }
    }

    /** Uses the eviction API, so pod disruption budgets are respected. */
    @Override
    public void drain(String node) {
        cordon(node, true);
        for (Map<String, Object> pod : list(builtIn("pods"))) {
            boolean stays = text(pod, "metadata", "ownerReferences", 0, "kind").equals("DaemonSet") || K8s.at(pod, "metadata", "annotations", "kubernetes.io/config.mirror") != null;
            if (text(pod, "spec", "nodeName").equals(node) && !stays) {
                try {
                    change("POST", builtIn("pods").path(namespace(pod), name(pod)) + "/eviction", Map.of("apiVersion", "policy/v1", "kind", "Eviction", "metadata", Map.of("name", name(pod), "namespace", namespace(pod))));
                } catch (KubernetesClientException e) {
                    if (e.getCode() != 429 && e.getCode() != 404) { // 429: a disruption budget holds this pod for now
                        throw e;
                    }
                }
            }
        }
    }

    @Override
    public void trigger(String ns, String cronJob) {
        Map<String, Object> cron = call("GET", builtIn("cronjobs").path(ns, cronJob), null);
        Map<String, Object> job = new LinkedHashMap<>();
        job.put("apiVersion", "batch/v1");
        job.put("kind", "Job");
        job.put("metadata", Map.of("name", cronJob.substring(0, Math.min(cronJob.length(), 45)) + "-manual-" + Long.toString(System.currentTimeMillis() / 1000, 36), "namespace", ns,
                "annotations", Map.of("cronjob.kubernetes.io/instantiate", "manual"),
                "ownerReferences", List.of(Map.of("apiVersion", "batch/v1", "kind", "CronJob", "name", cronJob, "uid", K8s.uid(cron), "controller", true))));
        job.put("spec", K8s.map(cron, "spec", "jobTemplate", "spec"));
        change("POST", builtIn("jobs").path(ns, null), job);
    }

    // ---- logs and shell ----

    @Override
    public Closeable logs(LogRequest q, Consumer<String> line, Runnable done) {
        var container = client.pods().inNamespace(q.namespace()).withName(q.pod()).inContainer(q.container());
        if (!q.follow() || q.previous()) {
            var lines = container.usingTimestamps();
            String text = (q.previous() ? lines.terminated().tailingLines(q.tail()) : q.since() != null ? lines.sinceTime(q.since().truncatedTo(ChronoUnit.SECONDS).toString()).tailingLines(q.tail()) : lines.tailingLines(q.tail())).getLog();
            text.lines().forEach(line);
            done.run();
            return () -> { };
        }
        LogWatch watch = container.usingTimestamps().tailingLines(q.tail()).watchLog();
        Thread.ofVirtual().start(() -> {
            try (BufferedReader in = new BufferedReader(new InputStreamReader(watch.getOutput(), StandardCharsets.UTF_8))) {
                for (String l; (l = in.readLine()) != null; ) {
                    line.accept(l);
                }
            } catch (IOException closed) {
                // the person closed the log window
            } finally {
                done.run();
            }
        });
        return watch;
    }

    @Override
    public Shell shell(String ns, String pod, String container, Consumer<byte[]> output, Runnable closed) {
        OutputStream out = new OutputStream() {
            @Override
            public void write(int b) {
                output.accept(new byte[] {(byte) b});
            }

            @Override
            public void write(byte[] b, int from, int length) {
                output.accept(Arrays.copyOfRange(b, from, from + length));
            }
        };
        ExecWatch exec = client.pods().inNamespace(ns).withName(pod).inContainer(container).redirectingInput().writingOutput(out).writingError(out).withTTY()
                .usingListener(new ExecListener() {
                    @Override
                    public void onClose(int code, String reason) {
                        closed.run();
                    }

                    @Override
                    public void onFailure(Throwable t, Response response) {
                        output.accept(("\r\nThe shell could not start: " + t.getMessage() + "\r\n").getBytes(StandardCharsets.UTF_8));
                        closed.run();
                    }
                }).exec("/bin/sh", "-c", "command -v bash >/dev/null && exec bash || exec sh");
        return new Shell() {
            @Override
            public void write(byte[] input) {
                try {
                    exec.getInput().write(input);
                    exec.getInput().flush();
                } catch (IOException e) {
                    close();
                }
            }

            @Override
            public void resize(int columns, int rows) {
                exec.resize(columns, rows);
            }

            @Override
            public void close() {
                exec.close();
            }
        };
    }

    // ---- metrics ----

    private List<Map<String, Object>> metricsServer(String plural) {
        return cached("list metrics " + plural, Duration.ofSeconds(10), () -> {
            try {
                return K8s.list(call("GET", "/apis/metrics.k8s.io/v1beta1/" + plural, null), "items");
            } catch (KubernetesClientException notInstalled) {
                return List.of();
            }
        });
    }

    @Override
    public Map<String, Usage> podUsage() {
        Map<String, Usage> out = new HashMap<>();
        containerUsage().forEach((pod, containers) -> out.put(pod, new Usage(containers.values().stream().mapToDouble(Usage::cpu).sum(), containers.values().stream().mapToDouble(Usage::mem).sum())));
        return out;
    }

    @Override
    public Map<String, Map<String, Usage>> containerUsage() {
        Map<String, Map<String, Usage>> out = new HashMap<>();
        for (Map<String, Object> m : metricsServer("pods")) {
            Map<String, Usage> containers = new HashMap<>();
            K8s.list(m, "containers").forEach(c -> containers.put(text(c, "name"), new Usage(K8s.cpu(K8s.at(c, "usage", "cpu")), K8s.memory(K8s.at(c, "usage", "memory")))));
            out.put(namespace(m) + "/" + name(m), containers);
        }
        return out;
    }

    @Override
    public Map<String, Usage> nodeUsage() {
        Map<String, Map<String, Object>> nodes = new HashMap<>();
        list(builtIn("nodes")).forEach(n -> nodes.put(name(n), n));
        Map<String, Usage> out = new HashMap<>();
        for (Map<String, Object> m : metricsServer("nodes")) {
            Map<String, Object> size = K8s.map(nodes.get(name(m)), "status", "allocatable");
            if (!size.isEmpty()) {
                out.put(name(m), new Usage(100 * K8s.cpu(K8s.at(m, "usage", "cpu")) / K8s.cpu(size.get("cpu")), 100 * K8s.memory(K8s.at(m, "usage", "memory")) / K8s.memory(size.get("memory"))));
            }
        }
        return out;
    }

    @Override
    public List<double[]> series(String metric, Duration range, int points) {
        String query = queries.get().get(metric);
        List<double[]> history = prometheus == null || query == null ? List.of()
                : cached("series " + metric + range + points, Duration.ofSeconds(10), () -> prometheus.range(query, range, points));
        if (!history.isEmpty() || !metric.equals("cpu") && !metric.equals("mem")) {
            return history;
        }
        // Without Prometheus the metrics server still knows the present, so gauges work and charts stay empty.
        var now = nodeUsage().values().stream().mapToDouble(u -> metric.equals("cpu") ? u.cpu() : u.mem()).average();
        return now.isPresent() ? List.of(new double[] {System.currentTimeMillis(), now.getAsDouble()}) : List.of();
    }

    @Override
    public List<double[]> objectSeries(boolean node, String ns, List<String> names, String metric, Duration range, int points) {
        if (prometheus == null || names.isEmpty()) {
            return List.of();
        }
        String pattern = pattern(names);
        String query = queries.get().get((node ? "node" : "pod") + (metric.equals("cpu") ? "Cpu" : "Mem"));
        return prometheus.range(Queries.fill(query, ns == null ? "" : ns, pattern), range, points);
    }

    @Override
    public Traffic traffic(String ns, String workload, List<String> pods, String group, Duration range, int points) {
        if (prometheus == null) {
            return ClusterGateway.super.traffic(ns, workload, pods, group, range, points);
        }
        return cached("traffic " + ns + "/" + workload + pods + group + range + points, Duration.ofSeconds(10), () -> {
            String names = pattern(pods);
            Map<String, String> own = queries.get();
            Map<String, Map<String, String>> sources = new LinkedHashMap<>();
            if (!own.getOrDefault("appRps", "").isBlank()) {
                sources.put("Your own queries", Map.of("rps", own.get("appRps"), "err", own.getOrDefault("appErr", ""), "p95", own.getOrDefault("appP95", "")));
            }
            sources.putAll(Queries.APPS);
            java.util.function.Function<String, List<double[]>> ask = query -> query == null || query.isBlank() ? List.of() : prometheus.range(Queries.fill(query, ns, names).replace("$workload", workload).replace("$group", group), range, points);
            Map<String, List<double[]>> series = new ConcurrentHashMap<>();
            Map<String, List<double[]>> found = new ConcurrentHashMap<>();
            try (var workers = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
                sources.forEach((source, q) -> workers.execute(() -> found.put(source, ask.apply(q.get("rps")))));
                List.of("netIn", "netOut", "messages", "lag").forEach(m -> workers.execute(() -> series.put(m, ask.apply(own.get(m)))));
            }
            String source = sources.keySet().stream().filter(s -> !found.getOrDefault(s, List.of()).isEmpty()).findFirst().orElse(null);
            if (source != null) {
                series.put("rps", found.get(source));
                List.of("err", "p95").parallelStream().forEach(m -> series.put(m, ask.apply(sources.get(source).get(m))));
            }
            series.values().removeIf(List::isEmpty);
            return new Traffic(true, source, Map.copyOf(series));
        });
    }

    private static String pattern(List<String> names) {
        return String.join("|", names.stream().map(n -> n.replace(".", "\\\\.")).toList());
    }

    @Override
    public Answer ask(String query) {
        return prometheus == null ? ClusterGateway.super.ask(query) : prometheus.ask(Queries.fill(query, "kube-system", ".*"));
    }

    // ---- alerts ----

    /** What the objects themselves show, plus whatever Prometheus is firing. */
    @Override
    public List<Alert> alerts() {
        List<Alert> out = new ArrayList<>();
        Map<String, List<Map<String, Object>>> failing = new LinkedHashMap<>();
        for (Map<String, Object> pod : list(builtIn("pods"))) {
            if (K8s.podTone(pod) == K8s.Tone.bad) {
                String owner = K8s.ownerName(pod);
                failing.computeIfAbsent(namespace(pod) + "/" + (owner.isEmpty() ? name(pod) : owner), k -> new ArrayList<>()).add(pod);
            }
        }
        failing.forEach((key, pods) -> {
            Map<String, Object> pod = pods.getFirst();
            String waiting = K8s.waitingReason(pod);
            String reason = waiting.isEmpty() ? "Failed" : waiting;
            String title = key.substring(key.indexOf('/') + 1);
            List<String> target = List.of("pods", namespace(pod), name(pod));
            Instant since = pods.stream().map(K8s::created).min(Comparator.naturalOrder()).orElseThrow();
            out.add(derived("KubePod" + reason, reason.contains("Image") ? "warning" : "critical", namespace(pod), key, target, since,
                    title + (reason.contains("Image") ? " cannot pull its image" : reason.equals("CrashLoopBackOff") ? " is crash looping" : " has failing pods"),
                    pods.size() + (pods.size() == 1 ? " pod reports " : " pods report ") + reason + ".",
                    reason.contains("Image") ? "Check that the image tag exists and that the cluster may pull it." : "Read the logs of the previous container, then check its limits and configuration.", "Open the pod"));
        });
        for (Map<String, Object> node : list(builtIn("nodes"))) {
            if (!K8s.ready(node)) {
                String changed = text(K8s.condition(node, "Ready"), "lastTransitionTime");
                out.add(derived("KubeNodeNotReady", "warning", "", name(node), List.of("nodes", "", name(node)), changed.isEmpty() ? K8s.created(node) : Instant.parse(changed),
                        name(node) + " is not ready", "The kubelet does not report this node as ready.", "Drain the node so its pods move, then check the kubelet.", "Open the node"));
            }
        }
        if (prometheus != null) {
            for (Map<String, Object> a : cached("alerts", Duration.ofSeconds(15), prometheus::alerts)) {
                Map<String, Object> labels = K8s.map(a, "labels");
                String rule = text(labels, "alertname");
                if (rule.equals("Watchdog") || out.stream().anyMatch(x -> x.rule().equals(rule) && x.namespace().equals(text(labels, "namespace")))) {
                    continue;
                }
                String pod = text(labels, "pod");
                String summary = text(a, "annotations", "description").isEmpty() ? text(a, "annotations", "message") : text(a, "annotations", "description");
                String severity = switch (text(labels, "severity")) {
                    case "critical" -> "critical";
                    case "warning" -> "warning";
                    default -> "info";
                };
                out.add(derived(rule, severity, text(labels, "namespace"), new java.util.TreeMap<>(labels).toString(), pod.isEmpty() ? List.of() : List.of("pods", text(labels, "namespace"), pod),
                        Instant.parse(text(a, "activeAt")), text(a, "annotations", "summary").isEmpty() ? rule : text(a, "annotations", "summary"), summary, "Follow the runbook for " + rule + ".", pod.isEmpty() ? "Open the cluster" : "Open the pod"));
            }
        }
        return out;
    }

    private Alert derived(String rule, String severity, String ns, String about, List<String> target, Instant since, String title, String summary, String advice, String action) {
        String alertId = java.util.UUID.nameUUIDFromBytes((id + "|" + rule + "|" + about).getBytes(StandardCharsets.UTF_8)).toString();
        return new Alert(alertId, severity, title, summary, id, ns, rule, target, "firing", since, null, null, null, severity.equals("critical") ? "err" : null, advice, action, List.of());
    }
}
