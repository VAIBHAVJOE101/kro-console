package com.kro.console.cluster;

import com.kro.console.alert.Alert;
import java.io.Closeable;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Consumer;

/**
 * Everything the console asks of one cluster. There are two implementations: a real cluster over the Kubernetes API,
 * and an in-memory one with sample data. Nothing above this interface knows which one it is talking to.
 * Permissions and audit are handled by the callers.
 */
public interface ClusterGateway {
    String version();

    List<ResourceKind> kinds();

    List<Map<String, Object>> list(ResourceKind kind);

    Optional<Map<String, Object>> get(ResourceKind kind, String namespace, String name);

    Map<String, Object> create(ResourceKind kind, Map<String, Object> object, boolean dryRun);

    Map<String, Object> replace(ResourceKind kind, Map<String, Object> object, boolean dryRun);

    void delete(ResourceKind kind, String namespace, String name);

    /** Reads the current object, changes it and writes it back. Tries again when something else wrote in between. */
    Map<String, Object> edit(ResourceKind kind, String namespace, String name, Consumer<Map<String, Object>> change);

    default int count(ResourceKind kind) {
        return list(kind).size();
    }

    default void restart(ResourceKind kind, String namespace, String name) {
        edit(kind, namespace, name, o -> K8s.child(K8s.child(K8s.child(K8s.child(o, "spec"), "template"), "metadata"), "annotations")
                .put("kubectl.kubernetes.io/restartedAt", Instant.now().toString()));
    }

    default void cordon(String node, boolean on) {
        edit(builtIn("nodes"), "", node, o -> {
            if (on) {
                K8s.child(o, "spec").put("unschedulable", true);
            } else {
                K8s.child(o, "spec").remove("unschedulable");
            }
        });
    }

    void drain(String node);

    void trigger(String namespace, String cronJob);

    /** Sends log lines, each starting with an RFC 3339 timestamp, until closed or finished. */
    Closeable logs(LogRequest request, Consumer<String> line, Runnable done);

    Shell shell(String namespace, String pod, String container, Consumer<byte[]> output, Runnable closed);

    /** CPU in millicores and memory in MiB for pods, keyed namespace/name. */
    Map<String, Usage> podUsage();

    /** The same for each container, keyed namespace/pod and then container. */
    Map<String, Map<String, Usage>> containerUsage();

    /** CPU and memory as percentages for nodes, keyed by name. */
    Map<String, Usage> nodeUsage();

    /** Points as [epoch millis, value]. Empty when the cluster has no source for the metric. */
    List<double[]> series(String metric, Duration range, int points);

    /** Summed usage of some pods, or the usage of one node, over time. */
    List<double[]> objectSeries(boolean node, String namespace, List<String> names, String metric, Duration range, int points);

    /**
     * What is known about the traffic of one workload. source names who measured the requests, or is empty when nobody did.
     * series has whichever of rps, err, p95, netIn, netOut, messages and lag exist.
     */
    record Traffic(boolean prometheus, String source, Map<String, List<double[]>> series) {}

    /** group is the Kafka consumer group, or empty. */
    default Traffic traffic(String namespace, String workload, List<String> pods, String group, Duration range, int points) {
        return new Traffic(false, null, Map.of());
    }

    List<Alert> alerts();

    /** Daily availability percentages, oldest first. Empty when unknown. */
    default List<Double> availability() {
        return List.of();
    }

    record Usage(double cpu, double mem) {}

    /** since may be empty. Clusters take it by the second, so earlier lines of the same second come along. */
    record LogRequest(String namespace, String pod, String container, int tail, boolean previous, boolean follow, Instant since) {}

    interface Shell extends Closeable {
        void write(byte[] input);

        void resize(int columns, int rows);

        @Override
        void close();
    }

    /** What a metric query gives right now, or why it gives nothing. */
    record Answer(Double value, String problem) {}

    default Answer ask(String query) {
        return new Answer(null, "This cluster has no Prometheus address.");
    }

    default Optional<ResourceKind> kind(String key) {
        return kinds().stream().filter(k -> k.key().equals(key)).findFirst();
    }

    default Optional<ResourceKind> kindOf(Map<String, Object> object) {
        return kinds().stream().filter(k -> k.kind().equals(object.get("kind")) && k.apiVersion().equals(object.get("apiVersion"))).findFirst();
    }

    default ResourceKind builtIn(String key) {
        return kind(key).orElseThrow(() -> new IllegalStateException("The cluster does not serve " + key));
    }
}
