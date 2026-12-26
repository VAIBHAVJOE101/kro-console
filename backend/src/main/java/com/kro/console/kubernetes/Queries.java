package com.kro.console.kubernetes;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The PromQL behind each chart, until the Settings page says otherwise. The ones for single objects contain $namespace, $pods and $nodes.
 * $pods and $nodes are regular expressions, $workload is the name of the workload and $group its Kafka consumer group.
 */
public final class Queries {
    public static final Map<String, String> DEFAULT;
    /** Requests, errors and latency for the gateways most clusters use. */
    public static final Map<String, Map<String, String>> GATEWAYS;

    /** Requests, errors and latency of one workload, measured by a mesh or by the application itself. The first one with data is used. */
    public static final Map<String, Map<String, String>> APPS;

    static {
        String pod = "namespace=\"$namespace\",pod=~\"$pods\"";
        Map<String, Map<String, String>> apps = new LinkedHashMap<>();
        // The sidecar of the workload, or the sidecars of those who call it.
        String here = "destination_workload_namespace=\"$namespace\",destination_workload=\"$workload\"";
        apps.put("Istio", app("istio_requests_total", "istio_request_duration_milliseconds_bucket", "response_code", 1, "reporter=\"destination\"," + here, "reporter=\"source\"," + here));
        apps.put("Spring Boot", app("http_server_requests_seconds_count", "http_server_requests_seconds_bucket", "status", 1000, pod, null));
        // The second form is what the eBPF agents write, which need no change to the application.
        apps.put("OpenTelemetry", app("http_server_request_duration_seconds_count", "http_server_request_duration_seconds_bucket", "http_response_status_code", 1000, pod, "k8s_namespace_name=\"$namespace\",k8s_pod_name=~\"$pods\""));
        APPS = java.util.Collections.unmodifiableMap(apps);

        Map<String, Map<String, String>> gateways = new LinkedHashMap<>();
        gateways.put("ingress-nginx", gateway("nginx_ingress_controller_requests", "", "status", "nginx_ingress_controller_request_duration_seconds_bucket", 1000));
        gateways.put("Istio", gateway("istio_requests_total", "reporter=\"destination\"", "response_code", "istio_request_duration_milliseconds_bucket", 1));
        gateways.put("Traefik", gateway("traefik_service_requests_total", "", "code", "traefik_service_request_duration_seconds_bucket", 1000));
        GATEWAYS = java.util.Collections.unmodifiableMap(gateways);

        Map<String, String> q = new LinkedHashMap<>(gateways.get("ingress-nginx"));
        q.put("cpu", "100 * (1 - avg(rate(node_cpu_seconds_total{mode=\"idle\"}[5m])))");
        q.put("mem", "100 * (1 - sum(node_memory_MemAvailable_bytes) / sum(node_memory_MemTotal_bytes))");
        q.put("net", "sum(rate(node_network_transmit_bytes_total{device!~\"lo|veth.*\"}[5m])) / 1e6");
        q.put("podCpu", "1000 * sum(rate(container_cpu_usage_seconds_total{container!=\"\",namespace=\"$namespace\",pod=~\"$pods\"}[5m]))");
        q.put("podMem", "sum(container_memory_working_set_bytes{container!=\"\",namespace=\"$namespace\",pod=~\"$pods\"}) / 1048576");
        q.put("nodeCpu", "100 * sum(rate(container_cpu_usage_seconds_total{id=\"/\",node=~\"$nodes\"}[5m])) / sum(kube_node_status_allocatable{resource=\"cpu\",node=~\"$nodes\"})");
        q.put("nodeMem", "100 * sum(container_memory_working_set_bytes{id=\"/\",node=~\"$nodes\"}) / sum(kube_node_status_allocatable{resource=\"memory\",node=~\"$nodes\"})");
        q.put("netIn", "sum(rate(container_network_receive_bytes_total{" + pod + "}[5m])) / 1024");
        q.put("netOut", "sum(rate(container_network_transmit_bytes_total{" + pod + "}[5m])) / 1024");
        q.put("messages", "sum(rate(kafka_consumer_fetch_manager_records_consumed_total{" + pod + "}[5m]))");
        q.put("lag", "sum(kafka_consumer_fetch_manager_records_lag{" + pod + "}) or sum(kafka_consumergroup_lag{consumergroup=\"$group\"})");
        q.put("appRps", "");
        q.put("appErr", "");
        q.put("appP95", "");
        DEFAULT = java.util.Collections.unmodifiableMap(q);
    }

    private Queries() {}

    private static Map<String, String> app(String count, String buckets, String status, int toMillis, String labels, String others) {
        java.util.function.BiFunction<String, String, String> either = (start, end) -> start + labels + end + (others == null ? "" : " or " + start + others + end);
        String all = "(" + either.apply("sum(rate(" + count + "{", "}[5m]))") + ")";
        String failed = "(" + either.apply("sum(rate(" + count + "{" + status + "=~\"5..\",", "}[5m]))") + " or vector(0))";
        Map<String, String> out = new LinkedHashMap<>();
        out.put("rps", all);
        out.put("err", "100 * " + failed + " / " + all);
        out.put("p95", (toMillis == 1 ? "" : toMillis + " * ") + "(" + either.apply("histogram_quantile(0.95, sum(rate(" + buckets + "{", "}[5m])) by (le))") + ")");
        return out;
    }

    private static Map<String, String> gateway(String requests, String only, String status, String buckets, int toMillis) {
        String all = "sum(rate(" + requests + (only.isEmpty() ? "" : "{" + only + "}") + "[5m]))";
        String failed = "sum(rate(" + requests + "{" + (only.isEmpty() ? "" : only + ",") + status + "=~\"5..\"}[5m]))";
        Map<String, String> out = new LinkedHashMap<>();
        out.put("rps", all);
        // Without any failure there is no series for it, which has to count as zero.
        out.put("err", "100 * (" + failed + " or vector(0)) / " + all);
        out.put("p95", (toMillis == 1 ? "" : toMillis + " * ") + "histogram_quantile(0.95, sum(rate(" + buckets + (only.isEmpty() ? "" : "{" + only + "}") + "[5m])) by (le))");
        return out;
    }

    static String fill(String query, String namespace, String names) {
        return query.replace("$namespace", namespace).replace("$pods", names).replace("$nodes", names);
    }
}
