package com.kro.console.optimize;

import static com.kro.console.cluster.K8s.at;
import static com.kro.console.cluster.K8s.name;
import static com.kro.console.cluster.K8s.namespace;
import static com.kro.console.cluster.K8s.number;
import static com.kro.console.cluster.K8s.text;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.FleetService;
import com.kro.console.cluster.K8s;
import com.kro.console.settings.SettingsStore;
import io.fabric8.kubernetes.client.KubernetesClientException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;

/** Works out what a cluster costs, where the money goes and what could be smaller. Reads only. */
@Service
public class Analyzer {
    /** Holds the replicas a sleeping workload had. Anyone can read it with kubectl and wake the workload without the console. */
    static final String AWAKE = "kro.dev/awake-replicas";
    static final int HOURS_TO_SUGGEST = 24;
    static final int HOURS_TO_AUTOMATE = 72;
    private static final Duration FRESH = Duration.ofSeconds(20);
    private static final List<String> KEYS = List.of("deployments", "statefulsets", "daemonsets");
    private static final double FULL = .85; // how far a node can be filled in practice
    private final ClusterRegistry registry;
    private final PolicyStore policies;
    private final UsageStore usage;
    private final SettingsStore settings;
    private final Map<String, Analysis> cache = new ConcurrentHashMap<>();

    public Analyzer(ClusterRegistry registry, PolicyStore policies, UsageStore usage, SettingsStore settings) {
        this.registry = registry;
        this.policies = policies;
        this.usage = usage;
        this.settings = settings;
    }

    /** Nodes of one pool. priced names where the price comes from, see Prices. enough is how many would carry today's requests, enoughAfter with every recommendation applied. */
    public record Pool(String name, String type, int nodes, int enough, int enoughAfter, double nodeCost, boolean spot, String priced) {}

    /** Something that costs money and that nothing uses. */
    public record Unused(String cluster, String key, String kind, String ns, String name, String why, double cost) {}

    /** Monthly costs. nodes is the bill for all nodes, reserved what pods request, used what they need. */
    public record Analysis(String cluster, Instant at, double nodes, double reserved, double used, double storage, List<Pool> pools, List<Workload> workloads, List<Unused> unused, List<String> instanceTypes) {}

    public void forget() {
        cache.clear();
    }

    public Analysis of(String cluster) {
        return cache.compute(cluster, (id, old) -> old != null && old.at.plus(FRESH).isAfter(Instant.now()) ? old : analyse(id));
    }

    static List<Map<String, Object>> list(ClusterGateway g, String key) {
        try {
            return g.kind(key).map(g::list).orElse(List.of());
        } catch (KubernetesClientException e) {
            if (e.getCode() == 403) { // the cluster account may not list this kind
                return List.of();
            }
            throw e;
        }
    }

    /** kind/name of the workload behind a pod, or empty. */
    static String owner(Map<String, Object> pod) {
        String kind = text(pod, "metadata", "ownerReferences", 0, "kind");
        return kind.isEmpty() ? "" : (kind.equals("ReplicaSet") ? "Deployment" : kind) + "/" + K8s.ownerName(pod);
    }

    static Rules rules(List<Policy> all, String cluster, String ns, String kind, String name) {
        Optional<Policy> closest = all.stream().filter(p -> p.covers(cluster, ns, kind, name)).max(Comparator.comparingInt(Policy::depth));
        return new Rules(closest.orElse(null), closest.map(Policy::rules).orElse(Policy.Rules.DEFAULT));
    }

    record Rules(Policy policy, Policy.Rules rules) {}

    private Analysis analyse(String cluster) {
        ClusterGateway g = registry.gateway(cluster);
        Prices prices = settings.prices();
        List<Policy> rules = policies.policies().stream().filter(p -> p.cluster().equals(cluster)).toList();
        List<Map<String, Object>> nodes = list(g, "nodes");
        List<Map<String, Object>> pods = list(g, "pods").stream().filter(p -> !List.of("Succeeded", "Failed").contains(text(p, "status", "phase"))).toList();

        // Real node prices scale everything on the nodes, so the parts still add up to the whole.
        double estimate = 0;
        double bill = 0;
        Map<String, Double> nodeCost = new HashMap<>();
        Map<String, Double> rates = new HashMap<>(); // turns the estimate for a pod into its share of the real price of its node, per month
        for (Map<String, Object> n : nodes) {
            double size = prices.of(room(n, "cpu"), room(n, "memory"), room(n, "nvidia.com/gpu"));
            double price = prices.node(cluster, FleetService.pool(n), instanceType(n), spot(n), size);
            estimate += size;
            bill += price;
            nodeCost.put(name(n), price * Prices.HOURS);
            rates.put(name(n), Prices.HOURS * (size > 0 ? price / size : 1));
        }
        double month = Prices.HOURS * (estimate > 0 ? bill / estimate : 1);

        Map<String, List<Map<String, Object>>> podsOf = new HashMap<>();
        Map<String, Double> rateOf = new HashMap<>();
        double reserved = 0;
        double used = 0;
        for (Map<String, Object> p : pods) {
            podsOf.computeIfAbsent(namespace(p) + "/" + owner(p), k -> new ArrayList<>()).add(p);
            double rate = rates.getOrDefault(text(p, "spec", "nodeName"), month);
            rateOf.put(namespace(p) + "/" + name(p), rate);
            double[] r = requests(p);
            reserved += prices.of(r[0], r[1], r[2]) * rate;
            used += prices.of(0, 0, r[2]) * rate;
        }
        for (Map.Entry<String, ClusterGateway.Usage> u : g.podUsage().entrySet()) {
            used += prices.of(u.getValue().cpu(), u.getValue().mem(), 0) * rateOf.getOrDefault(u.getKey(), month);
        }

        Map<String, UsageStore.Peak> peaks = usage.peaks(cluster);
        Map<String, Scaler> scalers = scalers(g);
        List<Workload> workloads = new ArrayList<>();
        for (String key : KEYS) {
            for (Map<String, Object> w : list(g, key)) {
                String kind = text(w, "kind");
                Rules r = rules(rules, cluster, namespace(w), kind, name(w));
                List<Map<String, Object>> own = podsOf.getOrDefault(namespace(w) + "/" + kind + "/" + name(w), List.of());
                double rate = own.stream().mapToDouble(p -> rateOf.get(namespace(p) + "/" + name(p))).average().orElse(month);
                workloads.add(workload(cluster, key, w, own, peaks, scalers.getOrDefault(namespace(w) + "/" + kind + "/" + name(w), Scaler.NONE), r, prices, rate));
            }
        }
        List<Unused> unused = unused(cluster, g, pods, prices);
        double storage = list(g, "persistentvolumeclaims").stream().mapToDouble(c -> storage(c, prices)).sum();
        return new Analysis(cluster, Instant.now(), bill * Prices.HOURS, reserved, used, storage,
                pools(cluster, prices, nodes, pods, workloads, nodeCost), workloads, unused, nodes.stream().map(Analyzer::instanceType).filter(t -> !t.isEmpty()).distinct().sorted().toList());
    }

    static String instanceType(Map<String, Object> node) {
        return text(node, "metadata", "labels", "node.kubernetes.io/instance-type");
    }

    /** Clouds and Karpenter each mark cheap nodes that may be taken away in their own way. */
    static boolean spot(Map<String, Object> node) {
        return "spot".equals(text(node, "metadata", "labels", "kubernetes.azure.com/scalesetpriority")) || "spot".equals(text(node, "metadata", "labels", "karpenter.sh/capacity-type"))
                || "SPOT".equals(text(node, "metadata", "labels", "eks.amazonaws.com/capacityType")) || "true".equals(text(node, "metadata", "labels", "cloud.google.com/gke-spot"));
    }

    /** What a node can give to pods, in millicores, MiB or cards. */
    private static double room(Map<String, Object> node, String what) {
        Object v = at(node, "status", "allocatable", what);
        v = v == null ? at(node, "status", "capacity", what) : v;
        return what.equals("cpu") ? K8s.cpu(v) : what.equals("memory") ? K8s.memory(v) : v == null ? 0 : Double.parseDouble(v.toString());
    }

    private static double[] requests(Map<String, Object> pod) {
        double[] sum = new double[3];
        for (Map<String, Object> c : K8s.list(pod, "spec", "containers")) {
            Size s = Size.of(c);
            add(sum, new double[] {s.cpu(), s.memory(), cards(c)}, 1);
        }
        return sum;
    }

    private static double cards(Map<String, Object> container) {
        Object v = at(container, "resources", "limits", "nvidia.com/gpu");
        return v == null ? 0 : Double.parseDouble(v.toString());
    }

    private static void add(double[] to, double[] what, double times) {
        for (int i = 0; i < to.length; i++) {
            to[i] += what[i] * times;
        }
    }

    // ---- workloads ----

    /** What already scales a workload, and by which resource. */
    private record Scaler(boolean cpu, boolean memory, boolean vertical, boolean events) {
        static final Scaler NONE = new Scaler(false, false, false, false);

        Scaler with(Scaler o) {
            return new Scaler(cpu || o.cpu, memory || o.memory, vertical || o.vertical, events || o.events);
        }
    }

    private static Map<String, Scaler> scalers(ClusterGateway g) {
        Map<String, Scaler> out = new HashMap<>();
        for (Map<String, Object> h : list(g, "horizontalpodautoscalers")) {
            List<String> shares = K8s.list(h, "spec", "metrics").stream().filter(m -> "Utilization".equals(text(m, "resource", "target", "type"))).map(m -> text(m, "resource", "name")).toList();
            boolean keda = "ScaledObject".equals(text(h, "metadata", "ownerReferences", 0, "kind"));
            scales(out, h, "scaleTargetRef", new Scaler(shares.contains("cpu"), shares.contains("memory"), false, keda));
        }
        list(g, "scaledobjects.keda.sh").forEach(s -> scales(out, s, "scaleTargetRef", new Scaler(false, false, false, true)));
        list(g, "verticalpodautoscalers.autoscaling.k8s.io").stream().filter(v -> !"Off".equals(text(v, "spec", "updatePolicy", "updateMode"))).forEach(v -> scales(out, v, "targetRef", new Scaler(false, false, true, false)));
        return out;
    }

    private static void scales(Map<String, Scaler> out, Map<String, Object> scaler, String ref, Scaler s) {
        String kind = text(scaler, "spec", ref, "kind");
        out.merge(namespace(scaler) + "/" + (kind.isEmpty() ? "Deployment" : kind) + "/" + text(scaler, "spec", ref, "name"), s, Scaler::with);
    }

    /** Argo CD and Flux put back whatever Git says, so a change made here would not last. */
    static String gitops(Map<String, Object> o) {
        Map<String, Object> labels = K8s.map(o, "metadata", "labels");
        if (!text(o, "metadata", "annotations", "argocd.argoproj.io/tracking-id").isEmpty() || labels.containsKey("argocd.argoproj.io/instance")) {
            return "Argo CD";
        }
        return labels.containsKey("kustomize.toolkit.fluxcd.io/name") || labels.containsKey("helm.toolkit.fluxcd.io/name") ? "Flux" : null;
    }

    static boolean system(String ns) {
        return ns.startsWith("kube-") || ns.equals("kro-system") || ns.equals("gatekeeper-system");
    }

    private static boolean killed(List<Map<String, Object>> pods, String container) {
        return pods.stream().flatMap(p -> K8s.list(p, "status", "containerStatuses").stream()).filter(s -> container.equals(s.get("name")))
                .anyMatch(s -> "OOMKilled".equals(text(s, "lastState", "terminated", "reason")) || "OOMKilled".equals(text(s, "state", "terminated", "reason")));
    }

    private static Workload workload(String cluster, String key, Map<String, Object> w, List<Map<String, Object>> pods, Map<String, UsageStore.Peak> peaks, Scaler scaler, Rules r, Prices prices, double month) {
        String ns = namespace(w);
        String kind = text(w, "kind");
        Policy.Rules rules = r.rules;
        int replicas = K8s.desired(w);
        boolean asleep = replicas == 0 && !text(w, "metadata", "annotations", AWAKE).isEmpty();
        int counted = asleep ? replicasBefore(w) : replicas;
        List<Workload.Part> parts = new ArrayList<>();
        List<String> notes = new ArrayList<>();
        int hours = Integer.MAX_VALUE;
        double cost = 0;
        double after = 0;
        double wasted = 0;
        double busiest = 0;
        boolean raise = false;
        boolean change = false;
        boolean gpu = false;
        for (Map<String, Object> c : K8s.list(w, "spec", "template", "spec", "containers")) {
            String container = text(c, "name");
            Size now = Size.of(c);
            UsageStore.Peak peak = peaks.getOrDefault(UsageStore.key(ns, kind, name(w), container), new UsageStore.Peak(0, 0, 0, 0));
            boolean killed = killed(pods, container);
            Size next = rules.off() || !rules.requests() || peak.hours() < HOURS_TO_SUGGEST && !killed ? now : next(now, peak, killed, scaler, rules);
            parts.add(new Workload.Part(container, now, peak.cpu(), peak.memory(), killed, next));
            hours = Math.min(hours, peak.hours());
            busiest = Math.max(busiest, peak.cpuTop());
            gpu |= cards(c) > 0;
            cost += prices.of(now.cpu(), now.memory(), cards(c));
            after += prices.of(next.cpu(), next.memory(), cards(c));
            if (peak.hours() > 0) {
                wasted += prices.of(Math.max(0, now.cpu() - peak.cpu()), Math.max(0, now.memory() - peak.memory()), 0);
            }
            raise |= next.cpu() > now.cpu() + 1 || next.memory() > now.memory() + 1;
            change |= !next.same(now);
            if (killed) {
                notes.add(container + " ran out of memory.");
            }
        }
        hours = parts.isEmpty() ? 0 : hours;
        String advice = null;
        double saving = 0;
        if (!rules.off() && counted > 0 && !asleep) {
            boolean quiet = key.equals("deployments") && hours >= HOURS_TO_AUTOMATE && busiest <= 5 && !gpu && !system(ns) && !scaler.events;
            if (quiet && (rules.idle() || !rules.automatic() || !change)) {
                advice = Run.IDLE;
                saving = cost * counted * month;
                notes.add("Almost no CPU use since " + (hours >= 160 ? "a week" : hours / 24 + " days") + ". Check that nobody needs it.");
            } else if (change) {
                advice = raise && after >= cost ? "raise" : Run.REQUESTS;
                saving = (cost - after) * counted * month;
            }
        }
        if (scaler.cpu && change) {
            notes.add("CPU stays as it is, because an autoscaler works with a share of it.");
        }
        if (scaler.memory && change) {
            notes.add("Memory stays as it is, because an autoscaler works with a share of it.");
        }
        boolean healthy = replicas > 0 && K8s.readyReplicas(w) >= replicas && pods.stream().noneMatch(p -> K8s.podTone(p) == K8s.Tone.bad);
        String git = gitops(w);
        String blocked = git != null && !rules.gitops() ? git + " manages it. Change it in Git, or let the policy include it."
                : system(ns) && (r.policy == null || r.policy.ns().isEmpty()) ? "System namespaces need a policy of their own."
                : scaler.vertical ? "A vertical pod autoscaler already sizes it."
                : null;
        return new Workload(cluster, key, kind, ns, name(w), replicas, cost * counted * month, asleep ? 0 : wasted * counted * month, parts, hours, advice, saving, notes, blocked,
                r.policy == null ? null : r.policy.id(), rules.mode(), asleep, healthy);
    }

    static int replicasBefore(Map<String, Object> w) {
        try {
            return Math.clamp(Integer.parseInt(text(w, "metadata", "annotations", AWAKE)), 1, 1000);
        } catch (NumberFormatException e) {
            return 1;
        }
    }

    /** The measured peak plus headroom. Small differences are not worth a restart. */
    static Size next(Size now, UsageStore.Peak peak, boolean killed, boolean keepCpu, boolean keepMemory, Policy.Rules rules) {
        double cpu = now.cpu();
        double memory = now.memory();
        if (peak.hours() >= HOURS_TO_SUGGEST) {
            if (!keepCpu || cpu == 0) {
                cpu = worth(cpu, Math.max(10, Math.ceil(peak.cpu() * (1 + rules.cpuHeadroom() / 100d) / 5) * 5), 10);
            }
            if (!keepMemory || memory == 0) {
                memory = worth(memory, Math.max(32, Math.ceil(peak.memory() * (1 + rules.memoryHeadroom() / 100d) / 8) * 8), 32);
            }
        }
        if (killed) { // the real need is unknown, only that the limit was too low
            double limit = Math.max(now.memoryLimit(), now.memory());
            memory = Math.max(memory, Math.ceil(Math.max(limit * 1.2, limit + 100) / 8) * 8);
        }
        double cpuLimit = now.cpuLimit() == 0 ? 0 : Math.max(now.cpuLimit(), cpu);
        double memoryLimit = now.memoryLimit() == 0 ? 0 : Math.max(now.memoryLimit(), memory);
        return new Size(cpu, memory, cpuLimit, memoryLimit);
    }

    private static Size next(Size now, UsageStore.Peak peak, boolean killed, Scaler scaler, Policy.Rules rules) {
        return scaler.vertical ? now : next(now, peak, killed, scaler.cpu, scaler.memory, rules);
    }

    private static double worth(double now, double next, double least) {
        return now > 0 && (Math.abs(next - now) < least || Math.abs(next - now) < now * .1) ? now : next;
    }

    // ---- nodes ----

    private static List<Pool> pools(String cluster, Prices prices, List<Map<String, Object>> nodes, List<Map<String, Object>> pods, List<Workload> workloads, Map<String, Double> nodeCost) {
        Map<String, double[]> smaller = new HashMap<>(); // what one pod of a workload would free
        for (Workload w : workloads) {
            if (w.proposesSize()) {
                double[] d = new double[3];
                w.parts().forEach(p -> add(d, new double[] {p.now().cpu() - p.next().cpu(), p.now().memory() - p.next().memory(), 0}, 1));
                smaller.put(w.ns() + "/" + w.kind() + "/" + w.name(), d);
            }
        }
        Map<String, List<Map<String, Object>>> byPool = new TreeMap<>();
        nodes.forEach(n -> byPool.computeIfAbsent(FleetService.pool(n), k -> new ArrayList<>()).add(n));
        List<Pool> out = new ArrayList<>();
        byPool.forEach((pool, members) -> {
            List<String> names = members.stream().map(K8s::name).toList();
            double[] room = new double[3];
            members.forEach(n -> add(room, new double[] {room(n, "cpu"), room(n, "memory"), room(n, "nvidia.com/gpu")}, 1d / members.size()));
            double[] everywhere = new double[3]; // daemon sets run once per node
            double[] now = new double[3];
            double[] after = new double[3];
            for (Map<String, Object> p : pods) {
                if (!names.contains(text(p, "spec", "nodeName"))) {
                    continue;
                }
                double[] need = requests(p);
                String owner = owner(p);
                if (owner.startsWith("DaemonSet/")) {
                    add(everywhere, need, 1d / members.size());
                } else {
                    add(now, need, 1);
                    add(after, need, 1);
                    add(after, smaller.getOrDefault(namespace(p) + "/" + owner, new double[3]), -1);
                }
            }
            boolean system = members.stream().anyMatch(n -> "system".equals(text(n, "metadata", "labels", "kubernetes.azure.com/mode")));
            int least = Math.min(members.size(), system ? 3 : 2);
            out.add(new Pool(pool, String.join(", ", members.stream().map(Analyzer::instanceType).distinct().sorted().toList()), members.size(), enough(now, room, everywhere, least, members.size()),
                    enough(after, room, everywhere, least, members.size()), names.stream().mapToDouble(nodeCost::get).average().orElse(0), members.stream().anyMatch(Analyzer::spot), prices.source(cluster, pool, instanceType(members.getFirst()))));
        });
        return out;
    }

    private static int enough(double[] need, double[] room, double[] everywhere, int least, int most) {
        int nodes = IntStream.range(0, 3).map(i -> {
            double free = room[i] * (i == 2 ? 1 : FULL) - everywhere[i];
            return need[i] <= 0 ? 0 : free <= 0 ? most : (int) Math.ceil(need[i] / free);
        }).max().orElse(0);
        return Math.clamp(nodes, least, most);
    }

    // ---- things nothing uses ----

    private static double storage(Map<String, Object> claim, Prices prices) {
        Object size = at(claim, "status", "capacity", "storage");
        return K8s.memory(size == null ? at(claim, "spec", "resources", "requests", "storage") : size) / 1024 * prices.storage();
    }

    private static List<Unused> unused(String cluster, ClusterGateway g, List<Map<String, Object>> pods, Prices prices) {
        List<Unused> out = new ArrayList<>();
        java.util.Set<String> mounted = new java.util.HashSet<>();
        pods.forEach(p -> K8s.list(p, "spec", "volumes").forEach(v -> mounted.add(namespace(p) + "/" + text(v, "persistentVolumeClaim", "claimName"))));
        List<Map<String, Object>> stateful = list(g, "statefulsets");
        // A workload at zero replicas, a suspended job and the like still count as users of their disks.
        for (String key : List.of("deployments", "statefulsets", "daemonsets", "jobs", "cronjobs")) {
            for (Map<String, Object> w : list(g, key)) {
                Object template = key.equals("cronjobs") ? at(w, "spec", "jobTemplate", "spec", "template") : at(w, "spec", "template");
                K8s.list(template, "spec", "volumes").forEach(v -> mounted.add(namespace(w) + "/" + text(v, "persistentVolumeClaim", "claimName")));
            }
        }
        List<Map<String, Object>> templates = Stream.of("deployments", "statefulsets").flatMap(k -> list(g, k).stream()).map(w -> K8s.map(w, "spec", "template")).toList();
        for (Map<String, Object> claim : list(g, "persistentvolumeclaims")) {
            if (mounted.contains(namespace(claim) + "/" + name(claim)) || K8s.created(claim).isAfter(Instant.now().minus(Duration.ofDays(1)))) {
                continue;
            }
            String why = "No pod or workload mounts this disk.";
            Map<String, Object> set = stateful.stream().filter(s -> namespace(s).equals(namespace(claim)) && ordinal(s, name(claim)) >= 0).findFirst().orElse(null);
            if (set != null) {
                boolean asleep = !text(set, "metadata", "annotations", AWAKE).isEmpty();
                int start = number(set, 0, "spec", "ordinals", "start");
                if (asleep || ordinal(set, name(claim)) < start + number(set, 1, "spec", "replicas")) {
                    continue;
                }
                why = "Left behind when " + name(set) + " was scaled down.";
            }
            out.add(new Unused(cluster, "persistentvolumeclaims", "PersistentVolumeClaim", namespace(claim), name(claim), why, storage(claim, prices)));
        }
        for (Map<String, Object> v : list(g, "persistentvolumes")) {
            if ("Released".equals(text(v, "status", "phase"))) {
                out.add(new Unused(cluster, "persistentvolumes", "PersistentVolume", "", name(v), "Its claim is gone, and the disk was kept.", K8s.memory(at(v, "spec", "capacity", "storage")) / 1024 * prices.storage()));
            }
        }
        for (Map<String, Object> s : list(g, "services")) {
            Map<String, Object> selector = K8s.map(s, "spec", "selector");
            if ("LoadBalancer".equals(text(s, "spec", "type")) && !selector.isEmpty() && Stream.concat(pods.stream().filter(p -> namespace(p).equals(namespace(s))), templates.stream()).noneMatch(p -> K8s.map(p, "metadata", "labels").entrySet().containsAll(selector.entrySet()))
                    && K8s.created(s).isBefore(Instant.now().minus(Duration.ofDays(1)))) {
                out.add(new Unused(cluster, "services", "Service", namespace(s), name(s), "This load balancer leads to no pod.", prices.balancer()));
            }
        }
        return out;
    }

    /** The number at the end of a claim made from a stateful set's template, or -1. */
    private static int ordinal(Map<String, Object> set, String claim) {
        for (Map<String, Object> t : K8s.list(set, "spec", "volumeClaimTemplates")) {
            String prefix = name(t) + "-" + name(set) + "-";
            if (claim.startsWith(prefix) && claim.substring(prefix.length()).matches("\\d{1,6}")) {
                return Integer.parseInt(claim.substring(prefix.length()));
            }
        }
        return -1;
    }
}
