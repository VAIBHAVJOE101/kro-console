package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.kubernetes.KubernetesGateway;
import com.kro.console.support.Json;
import io.fabric8.kubernetes.client.ConfigBuilder;
import io.fabric8.kubernetes.client.KubernetesClientBuilder;
import io.fabric8.kubernetes.client.KubernetesClientException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The real-cluster code, run against a server that answers like a Kubernetes API server. */
class KubernetesGatewayTest {
    private FakeCluster server;
    private ClusterGateway gateway;

    @BeforeEach
    void start() throws Exception {
        server = new FakeCluster();
        gateway = gateway(server.url());
        server.on("GET /api/v1/nodes", items(Map.of("metadata", Map.of("name", "n1", "creationTimestamp", "2026-01-01T00:00:00Z"), "status",
                Map.of("allocatable", Map.of("cpu", "4", "memory", "8Gi"), "conditions", List.of(Map.of("type", "Ready", "status", "True"))))));
        server.on("GET /api/v1/pods", items(pod("web-1", "Deployment"), pod("agent-1", "DaemonSet")));
    }

    private ClusterGateway gateway(String prometheus) {
        var client = new KubernetesClientBuilder().withConfig(new ConfigBuilder().withAutoConfigure(false).withMasterUrl(server.url()).withRequestRetryBackoffLimit(0).build()).build();
        return new KubernetesGateway("c1", client, prometheus, () -> Map.of("cpu", "up", "podCpu", "pod_cpu{pod=~\"$pods\",namespace=\"$namespace\"}"));
    }

    @AfterEach
    void stop() {
        server.close();
    }

    private static Map<String, Object> items(Object... all) {
        return Map.of("items", List.of(all));
    }

    private static Map<String, Object> pod(String name, String owner) {
        return Map.of("metadata", Map.of("name", name, "namespace", "shop", "creationTimestamp", "2026-01-01T00:00:00Z", "managedFields", List.of(), "ownerReferences", List.of(Map.of("kind", owner, "name", "x"))),
                "spec", Map.of("nodeName", "n1"), "status", Map.of("phase", "Running", "containerStatuses", List.of(Map.of("name", "app", "ready", false, "state", Map.of("waiting", Map.of("reason", "CrashLoopBackOff"))))));
    }

    @Test
    void discoversEveryKindIncludingCustomOnes() {
        assertThat(gateway.version()).isEqualTo("1.35.2");
        assertThat(gateway.kinds()).extracting(ResourceKind::kind).containsExactlyInAnyOrder("Pod", "Node", "Namespace", "Secret", "Deployment", "ReplicaSet", "CronJob", "Job", "Backup");
        ResourceKind backup = gateway.kinds().stream().filter(k -> k.kind().equals("Backup")).findFirst().orElseThrow();
        server.on("GET /apis/example.com/v1beta1/backups", items(Map.of("metadata", Map.of("name", "nightly", "namespace", "shop"))));
        assertThat(gateway.list(backup)).singleElement().satisfies(o -> assertThat(o).containsEntry("kind", "Backup").containsEntry("apiVersion", "example.com/v1beta1"));
    }

    @Test
    void readsOneObjectOrNothing() {
        server.on("GET /api/v1/namespaces/shop/pods/web-1", pod("web-1", "Deployment"));
        assertThat(gateway.get(gateway.builtIn("pods"), "shop", "web-1")).hasValueSatisfying(o -> assertThat(K8s.map(o, "metadata")).doesNotContainKey("managedFields"));
        assertThat(gateway.get(gateway.builtIn("pods"), "shop", "gone")).isEmpty();
    }

    @Test
    void retriesAnActionWhenSomeoneElseWasFaster() {
        String path = "/apis/apps/v1/namespaces/shop/deployments/web";
        server.on("GET " + path, Map.of("metadata", Map.of("name", "web", "namespace", "shop", "resourceVersion", "7"), "spec", Map.of("replicas", 2)));
        server.answers.put("PUT " + path, new FakeCluster.Answer(409, "{\"kind\":\"Status\",\"message\":\"conflict\",\"code\":409}"));
        assertThatThrownBy(() -> gateway.edit(gateway.builtIn("deployments"), "shop", "web", o -> K8s.child(o, "spec").put("replicas", 5))).isInstanceOf(KubernetesClientException.class);
        List<FakeCluster.Call> puts = server.calls.stream().filter(c -> c.method().equals("PUT")).toList();
        assertThat(puts).hasSize(4);
        assertThat(puts.getFirst().body()).contains("\"replicas\":5").contains("\"resourceVersion\":\"7\"");
    }

    @Test
    void passesDryRunsToTheCluster() {
        server.on("POST /api/v1/namespaces/shop/pods", pod("new", "Deployment"));
        gateway.create(gateway.builtIn("pods"), Json.readMap("{\"metadata\":{\"name\":\"new\",\"namespace\":\"shop\"}}"), true);
        assertThat(server.calls).anyMatch(c -> c.method().equals("POST") && c.query().equals("dryRun=All"));
    }

    @Test
    void drainsThroughTheEvictionApiAndLeavesDaemonSets() {
        server.on("GET /api/v1/nodes/n1", Map.of("metadata", Map.of("name", "n1"), "spec", Map.of()));
        server.on("PUT /api/v1/nodes/n1", Map.of());
        server.answers.put("POST /api/v1/namespaces/shop/pods/web-1/eviction", new FakeCluster.Answer(201, "{}"));
        gateway.drain("n1");
        assertThat(server.calls).anyMatch(c -> c.method().equals("PUT") && c.body().contains("\"unschedulable\":true"));
        assertThat(server.calls.stream().filter(c -> c.path().endsWith("/eviction"))).singleElement().satisfies(c -> assertThat(c.path()).contains("web-1"));
    }

    @Test
    void readsLogsAndUsageAndMetrics() {
        server.on("GET /api/v1/namespaces/shop/pods/web-1/log", "2026-01-01T00:00:00Z one\n2026-01-01T00:00:01Z two\n");
        List<String> lines = new ArrayList<>();
        boolean[] done = {false};
        gateway.logs(new ClusterGateway.LogRequest("shop", "web-1", "app", 50, false, false, null), lines::add, () -> done[0] = true);
        assertThat(lines).containsExactly("2026-01-01T00:00:00Z one", "2026-01-01T00:00:01Z two");
        assertThat(done[0]).isTrue();
        assertThat(server.calls).anyMatch(c -> c.path().endsWith("/log") && c.query().contains("tailLines=50") && c.query().contains("container=app"));

        server.on("GET /apis/metrics.k8s.io/v1beta1/pods", items(Map.of("metadata", Map.of("name", "web-1", "namespace", "shop"), "containers", List.of(Map.of("usage", Map.of("cpu", "250m", "memory", "64Mi"))))));
        server.on("GET /apis/metrics.k8s.io/v1beta1/nodes", items(Map.of("metadata", Map.of("name", "n1"), "usage", Map.of("cpu", "1", "memory", "2Gi"))));
        assertThat(gateway.podUsage().get("shop/web-1")).isEqualTo(new ClusterGateway.Usage(250, 64));
        assertThat(gateway.nodeUsage().get("n1")).isEqualTo(new ClusterGateway.Usage(25, 25));

        // Without a Prometheus the present still comes from the metrics server.
        assertThat(gateway(null).series("cpu", Duration.ofHours(1), 10)).singleElement().satisfies(p -> assertThat(p[1]).isEqualTo(25));
        server.on("GET /api/v1/query_range", "{\"status\":\"success\",\"data\":{\"result\":[{\"values\":[[1700000000,\"12.5\"],[1700000060,\"13\"]]}]}}");
        assertThat(gateway.series("cpu", Duration.ofHours(1), 10)).hasSize(2).first().satisfies(p -> assertThat(p).containsExactly(1700000000000.0, 12.5));
    }

    @Test
    void asksPrometheusAboutOneWorkload() {
        server.on("GET /api/v1/query_range", "{\"status\":\"success\",\"data\":{\"result\":[{\"values\":[[1700000000,\"3\"]]}]}}");
        ClusterGateway.Traffic t = gateway.traffic("shop", "web", List.of("web-1.a"), "orders", Duration.ofHours(1), 10);
        assertThat(t.source()).isEqualTo("Istio"); // the first one that has data
        assertThat(t.series()).containsKeys("rps", "err", "p95");
        assertThat(server.calls).anyMatch(c -> decoded(c).contains("destination_workload_namespace=\"shop\",destination_workload=\"web\"")).anyMatch(c -> decoded(c).contains("pod=~\"web-1\\\\.a\""));
        assertThat(server.calls).noneMatch(c -> decoded(c).contains("$"));
        server.on("GET /api/v1/query", "{\"status\":\"success\",\"data\":{\"resultType\":\"vector\",\"result\":[]}}");
        assertThat(gateway.ask("up").problem()).startsWith("No data");
        server.on("GET /api/v1/query", "{\"status\":\"success\",\"data\":{\"resultType\":\"vector\",\"result\":[{\"value\":[1700000000,\"7\"]}]}}");
        assertThat(gateway.ask("up").value()).isEqualTo(7);
        assertThat(gateway(null).traffic("shop", "web", List.of("web-1"), "", Duration.ofHours(1), 10).prometheus()).isFalse();
    }

    private static String decoded(FakeCluster.Call c) {
        return c.query() == null ? "" : java.net.URLDecoder.decode(c.query(), java.nio.charset.StandardCharsets.UTF_8);
    }

    @Test
    void readsLogsFromAMomentOn() {
        server.on("GET /api/v1/namespaces/shop/pods/web-1/log", "2026-01-01T10:00:00.5Z one\n");
        List<String> lines = new java.util.ArrayList<>();
        gateway.logs(new ClusterGateway.LogRequest("shop", "web-1", "app", 50, false, false, java.time.Instant.parse("2026-01-01T10:00:00.4Z")), lines::add, () -> { });
        assertThat(lines).hasSize(1);
        assertThat(server.calls).anyMatch(c -> decoded(c).contains("sinceTime=2026-01-01T10:00:00Z"));
    }

    @Test
    void raisesAlertsFromTheObjectsThemselves() {
        assertThat(gateway.alerts()).anySatisfy(a -> {
            assertThat(a.severity()).isEqualTo("critical");
            assertThat(a.namespace()).isEqualTo("shop");
        });
    }
}
