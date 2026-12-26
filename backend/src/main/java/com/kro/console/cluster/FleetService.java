package com.kro.console.cluster;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.Person;
import com.kro.console.alert.Alert;
import com.kro.console.alert.AlertService;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/** Summaries of every cluster a person can see. Slow or broken clusters never hold up the others. */
@Service
public class FleetService {
    private static final Duration PATIENCE = Duration.ofSeconds(8);
    private static final List<String> WORKLOADS = List.of("deployments", "statefulsets", "daemonsets", "jobs", "cronjobs");
    private static final List<String> METRICS = List.of("cpu", "mem", "rps", "err", "p95", "net");
    private final ClusterRegistry registry;
    private final ResourceService resources;
    private final AccessPolicy policy;
    private final AlertService alerts;
    private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();

    public FleetService(ClusterRegistry registry, ResourceService resources, AccessPolicy policy, AlertService alerts) {
        this.registry = registry;
        this.resources = resources;
        this.policy = policy;
        this.alerts = alerts;
    }

    public record Nodes(int ready, int total, Map<String, Integer> pools) {}

    public record NamespaceUse(String name, int pods, double cpu, double mem, double limit) {}

    public record Summary(String id, String subscription, String environment, String region, String source, Instant addedAt, String version, String problem, String health, String healthText,
                          Nodes nodes, Map<String, Map<K8s.Tone, Integer>> workloads, Map<String, Double> now, Map<String, List<double[]>> trend, List<NamespaceUse> namespaces, List<Double> availability, String apiServer, Instant tokenExpiresAt) {}

    public List<Summary> summaries(Person p) {
        List<CompletableFuture<Summary>> work = registry.clusters().stream().filter(c -> policy.sees(p, c))
                .map(c -> CompletableFuture.supplyAsync(() -> summary(p, c), workers).completeOnTimeout(null, PATIENCE.toMillis(), TimeUnit.MILLISECONDS)
                        .handle((s, error) -> s != null ? s : unreachable(c, error))).toList();
        return work.stream().map(CompletableFuture::join).toList();
    }

    private static boolean expired(ClusterStore.Cluster c) {
        return c.tokenExpiresAt() != null && c.tokenExpiresAt().isBefore(Instant.now());
    }

    private static Summary unreachable(ClusterStore.Cluster c, Throwable error) {
        if (error != null) {
            LoggerFactory.getLogger(FleetService.class).warn("Could not read cluster {}: {}", c.id(), error.getMessage());
        }
        return new Summary(c.id(), c.subscription(), c.environment(), c.region(), c.source(), c.addedAt(), "", expired(c) ? "The token of this cluster has expired. Replace it to connect again." : "The backend cannot reach this cluster right now.", "bad", "Unreachable",
                new Nodes(0, 0, Map.of()), Map.of(), Map.of(), Map.of(), List.of(), List.of(), c.apiServer(), c.tokenExpiresAt());
    }

    private Summary summary(Person p, ClusterStore.Cluster c) {
        ClusterGateway g = registry.gateway(c.id());
        Map<String, Map<K8s.Tone, Integer>> workloads = new LinkedHashMap<>();
        List<Map<String, Object>> pods = resources.peek(p, c, g, "pods");
        workloads.put("pods", tones(g.builtIn("pods"), pods));
        WORKLOADS.forEach(key -> g.kind(key).ifPresent(kind -> workloads.put(key, tones(kind, resources.peek(p, c, g, key)))));
        List<Map<String, Object>> nodes = resources.peek(p, c, g, "nodes");
        Map<String, Integer> pools = new TreeMap<>();
        nodes.forEach(n -> pools.merge(pool(n), 1, Integer::sum));

        Map<String, Double> now = new LinkedHashMap<>();
        Map<String, List<double[]>> trend = new LinkedHashMap<>();
        for (String metric : METRICS) {
            List<double[]> points = g.series(metric, Duration.ofHours(1), 32);
            if (!points.isEmpty()) {
                now.put(metric, points.getLast()[1]);
                trend.put(metric, points);
            }
        }
        List<Alert> open = alerts.ofCluster(c.id()).stream().filter(a -> a.open() && !a.state().equals("silenced") && policy.seesNamespace(p, c, a.namespace())).toList();
        boolean critical = open.stream().anyMatch(a -> a.severity().equals("critical"));
        long serious = open.stream().filter(a -> !a.severity().equals("info")).count();
        String text = serious == 0 ? "Healthy" : critical ? "Critical" : serious == 1 ? "1 warning" : serious + " warnings";
        return new Summary(c.id(), c.subscription(), c.environment(), c.region(), c.source(), c.addedAt(), g.version(), null, critical ? "bad" : serious > 0 ? "warn" : "ok", text,
                new Nodes((int) nodes.stream().filter(K8s::ready).count(), nodes.size(), pools), workloads, now, trend, namespaces(pods, g.podUsage()), g.availability(), c.apiServer(), c.tokenExpiresAt());
    }

    /** The node pool label differs per provider. */
    public static String pool(Map<String, Object> node) {
        for (String label : List.of("agentpool", "kubernetes.azure.com/agentpool", "eks.amazonaws.com/nodegroup", "cloud.google.com/gke-nodepool", "karpenter.sh/nodepool")) {
            String value = K8s.text(node, "metadata", "labels", label);
            if (!value.isEmpty()) {
                return value;
            }
        }
        return "default";
    }

    private static Map<K8s.Tone, Integer> tones(ResourceKind kind, List<Map<String, Object>> objects) {
        Map<K8s.Tone, Integer> out = new java.util.EnumMap<>(K8s.Tone.class);
        objects.forEach(o -> out.merge(K8s.tone(kind, o), 1, Integer::sum));
        return out;
    }

    private static List<NamespaceUse> namespaces(List<Map<String, Object>> pods, Map<String, ClusterGateway.Usage> usage) {
        Map<String, NamespaceUse> out = new LinkedHashMap<>();
        for (Map<String, Object> pod : pods) {
            String ns = K8s.namespace(pod);
            ClusterGateway.Usage u = usage.getOrDefault(ns + "/" + K8s.name(pod), new ClusterGateway.Usage(0, 0));
            out.merge(ns, new NamespaceUse(ns, 1, u.cpu(), u.mem(), K8s.memoryLimit(pod)), (a, b) -> new NamespaceUse(ns, a.pods + 1, a.cpu + b.cpu, a.mem + b.mem, a.limit + b.limit));
        }
        return out.values().stream().sorted(java.util.Comparator.comparingDouble(NamespaceUse::mem).reversed()).toList();
    }

    public record KindCount(ResourceKind kind, int count) {}

    public record Detail(String version, List<KindCount> kinds, List<String> namespaces) {}

    /** What the cluster serves, how many objects of each kind the person can see, and their namespaces. */
    public Detail detail(Person p, ClusterStore.Cluster c) {
        ClusterGateway g = registry.gateway(c.id());
        List<CompletableFuture<KindCount>> counts = g.kinds().stream().map(k -> CompletableFuture.supplyAsync(() -> new KindCount(k, count(p, c, g, k)), workers)).toList();
        List<String> namespaces = g.list(g.builtIn("namespaces")).stream().map(K8s::name).filter(ns -> policy.seesNamespace(p, c, ns)).sorted().toList();
        return new Detail(g.version(), counts.stream().map(CompletableFuture::join).toList(), namespaces);
    }

    private int count(Person p, ClusterStore.Cluster c, ClusterGateway g, ResourceKind kind) {
        try {
            return policy.seesAll(p, c, kind) ? g.count(kind) : resources.peek(p, c, g, kind.key()).size();
        } catch (RuntimeException e) { // for example a kind the backend's own account may not list
            return 0;
        }
    }

    public record Hit(String cluster, String key, String kind, String category, String namespace, String name) {}

    public List<Hit> search(Person p, String text) {
        List<CompletableFuture<List<Hit>>> work = registry.clusters().stream().filter(c -> policy.sees(p, c)).map(c -> CompletableFuture.supplyAsync(() -> {
            List<Hit> hits = new ArrayList<>();
            ClusterGateway g = registry.gateway(c.id());
            for (String key : List.of("deployments", "statefulsets", "daemonsets", "services", "configmaps", "cronjobs", "nodes", "pods")) {
                ResourceKind kind = g.builtIn(key);
                resources.peek(p, c, g, key).stream().filter(o -> K8s.name(o).contains(text)).limit(10).forEach(o -> hits.add(new Hit(c.id(), key, kind.kind(), kind.category(), K8s.namespace(o), K8s.name(o))));
            }
            return hits;
        }, workers).completeOnTimeout(List.of(), 3, TimeUnit.SECONDS).exceptionally(e -> List.of())).toList();
        List<Hit> all = new ArrayList<>(work.stream().flatMap(f -> f.join().stream()).toList());
        all.sort(java.util.Comparator.comparing((Hit h) -> !h.name.startsWith(text)).thenComparing(h -> h.key.equals("pods")));
        return all.stream().limit(40).toList();
    }
}
