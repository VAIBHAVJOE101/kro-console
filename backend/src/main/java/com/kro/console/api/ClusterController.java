package com.kro.console.api;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.FleetService;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.cluster.ResourceService;
import com.kro.console.support.ApiException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Fleet and cluster summaries, metrics and search. */
@RestController
@RequestMapping("/api")
class ClusterController {
    private static final Set<String> METRICS = Set.of("cpu", "mem", "rps", "err", "p95", "net");
    private final FleetService fleet;
    private final ClusterStore store;
    private final ClusterRegistry registry;
    private final ResourceService resources;
    private final AccessPolicy policy;
    private final Guard guard;
    private final AuditLog audit;

    ClusterController(FleetService fleet, ClusterStore store, ClusterRegistry registry, ResourceService resources, AccessPolicy policy, Guard guard, AuditLog audit) {
        this.fleet = fleet;
        this.store = store;
        this.registry = registry;
        this.resources = resources;
        this.policy = policy;
        this.guard = guard;
        this.audit = audit;
    }

    record Fleet(List<ClusterStore.Tenant> tenants, List<ClusterStore.Subscription> subscriptions, List<FleetService.Summary> clusters) {}

    @GetMapping("/fleet")
    Fleet fleet(Actor a) {
        List<FleetService.Summary> clusters = fleet.summaries(a.person());
        boolean all = policy.hasSomewhere(a.person(), "iam") || policy.hasSomewhere(a.person(), "onboard");
        List<ClusterStore.Subscription> subscriptions = store.subscriptions().stream().filter(s -> all || clusters.stream().anyMatch(c -> c.subscription().equals(s.id()))).toList();
        List<ClusterStore.Tenant> tenants = store.tenants().stream().filter(t -> subscriptions.stream().anyMatch(s -> s.tenant().equals(t.id()))).toList();
        return new Fleet(tenants, subscriptions, clusters);
    }

    @GetMapping("/clusters/{cluster}")
    FleetService.Detail cluster(Actor a, @PathVariable String cluster) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        audit.appendRead(AuditEvent.by(a).read("Opened cluster").on(cluster, "", "", "").build());
        return fleet.detail(a.person(), c);
    }

    record Usage(Map<String, ClusterGateway.Usage> pods, Map<String, ClusterGateway.Usage> nodes) {}

    @GetMapping("/clusters/{cluster}/usage")
    Usage usage(Actor a, @PathVariable String cluster) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        ClusterGateway g = registry.gateway(cluster);
        Set<String> pods = resources.peek(a.person(), c, g, "pods").stream().map(p -> K8s.namespace(p) + "/" + K8s.name(p)).collect(Collectors.toSet());
        Set<String> nodes = resources.peek(a.person(), c, g, "nodes").stream().map(K8s::name).collect(Collectors.toSet());
        return new Usage(only(g.podUsage(), pods), only(g.nodeUsage(), nodes));
    }

    private static Map<String, ClusterGateway.Usage> only(Map<String, ClusterGateway.Usage> all, Set<String> names) {
        Map<String, ClusterGateway.Usage> out = new LinkedHashMap<>(all);
        out.keySet().retainAll(names);
        return out;
    }

    private static Duration range(int seconds) {
        return Duration.ofSeconds(Math.clamp(seconds, 300, 30 * 86_400));
    }

    /** Points per metric and cluster. A cluster without a source for a metric is left out. */
    @GetMapping("/metrics")
    Map<String, Map<String, List<double[]>>> metrics(Actor a, @RequestParam List<String> metric, @RequestParam List<String> cluster, @RequestParam(defaultValue = "3600") int range,
                                                     @RequestParam(defaultValue = "60") int points) {
        if (!METRICS.containsAll(metric)) {
            throw ApiException.badRequest("Known metrics are " + String.join(", ", METRICS.stream().sorted().toList()) + ".");
        }
        cluster.forEach(id -> guard.cluster(a, id));
        Map<String, Map<String, List<double[]>>> out = new LinkedHashMap<>();
        for (String m : metric) {
            Map<String, List<double[]>> byCluster = new LinkedHashMap<>();
            cluster.stream().limit(20).toList().parallelStream().map(id -> Map.entry(id, seriesOf(id, m, range(range), Math.clamp(points, 2, 200)))).toList().stream().filter(e -> !e.getValue().isEmpty())
                    .forEach(e -> byCluster.put(e.getKey(), e.getValue()));
            out.put(m, byCluster);
        }
        return out;
    }

    private List<double[]> seriesOf(String cluster, String metric, Duration range, int points) {
        try {
            return registry.gateway(cluster).series(metric, range, points);
        } catch (RuntimeException e) {
            return List.of();
        }
    }

    /** CPU and memory over time for one node, or for some pods added together. */
    @GetMapping("/clusters/{cluster}/metrics/{key}")
    Map<String, List<double[]>> objectMetrics(Actor a, @PathVariable String cluster, @PathVariable String key, @RequestParam(defaultValue = "") String ns, @RequestParam List<String> name,
                                              @RequestParam(defaultValue = "3600") int range, @RequestParam(defaultValue = "60") int points) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        ClusterGateway g = registry.gateway(cluster);
        boolean node = key.equals("nodes");
        if (!node && !key.equals("pods")) {
            throw ApiException.badRequest("Metrics exist for pods and nodes.");
        }
        ResourceKind kind = g.builtIn(key);
        Set<String> visible = resources.peek(a.person(), c, g, kind.key()).stream().filter(o -> node || K8s.namespace(o).equals(ns)).map(K8s::name).collect(Collectors.toSet());
        List<String> names = name.stream().filter(visible::contains).limit(200).toList();
        if (names.isEmpty()) {
            return Map.of("cpu", List.of(), "mem", List.of());
        }
        int n = Math.clamp(points, 2, 200);
        return Map.of("cpu", g.objectSeries(node, ns, names, "cpu", range(range), n), "mem", g.objectSeries(node, ns, names, "mem", range(range), n));
    }

    /** Requests, network and Kafka figures of one workload, as far as somebody measures them. */
    @GetMapping("/clusters/{cluster}/traffic")
    ClusterGateway.Traffic traffic(Actor a, @PathVariable String cluster, @RequestParam String ns, @RequestParam String workload, @RequestParam List<String> pod, @RequestParam(defaultValue = "") String group,
                                   @RequestParam(defaultValue = "3600") int range, @RequestParam(defaultValue = "60") int points) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        if (!workload.matches("[a-z0-9.-]{1,253}") || !group.matches("[A-Za-z0-9._-]{0,249}")) {
            throw ApiException.badRequest("That is not the name of a workload or a consumer group.");
        }
        ClusterGateway g = registry.gateway(cluster);
        Set<String> visible = resources.peek(a.person(), c, g, "pods").stream().filter(o -> K8s.namespace(o).equals(ns) && (K8s.name(o).startsWith(workload + "-") || K8s.name(o).equals(workload))).map(K8s::name).collect(Collectors.toSet());
        List<String> names = pod.stream().filter(visible::contains).sorted().limit(200).toList();
        return names.isEmpty() ? new ClusterGateway.Traffic(c.prometheusUrl() != null || c.source().equals(ClusterStore.SAMPLE), null, Map.of()) : g.traffic(ns, workload, names, group, range(range), Math.clamp(points, 2, 200));
    }

    @GetMapping("/search")
    List<FleetService.Hit> search(Actor a, @RequestParam String q) {
        return q.trim().length() < 2 ? List.of() : fleet.search(a.person(), q.trim().toLowerCase());
    }
}
