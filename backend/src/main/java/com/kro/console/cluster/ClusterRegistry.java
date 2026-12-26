package com.kro.console.cluster;

import com.kro.console.kubernetes.KubernetesConnector;
import com.kro.console.sample.SampleEstate;
import com.kro.console.support.ApiException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/** Finds the gateway of a connected cluster. The cluster's source decides whether it is real or sample. */
@Component
public class ClusterRegistry {
    private final ClusterStore store;
    private final KubernetesConnector kubernetes;
    private final SampleEstate sample;
    private final Map<String, Opened> open = new ConcurrentHashMap<>();

    private record Opened(ClusterStore.Cluster cluster, ClusterGateway gateway) {}

    public ClusterRegistry(ClusterStore store, KubernetesConnector kubernetes, ObjectProvider<SampleEstate> sample) {
        this.store = store;
        this.kubernetes = kubernetes;
        this.sample = sample.getIfAvailable();
    }

    /** Sample clusters disappear when sample data is turned off, even if the database still lists them. */
    public List<ClusterStore.Cluster> clusters() {
        return store.clusters().stream().filter(c -> sample != null || c.source().equals(ClusterStore.KUBERNETES)).toList();
    }

    public ClusterStore.Cluster cluster(String id) {
        return clusters().stream().filter(c -> c.id().equals(id)).findFirst().orElseThrow(() -> ApiException.notFound("There is no cluster called " + id + "."));
    }

    public ClusterGateway gateway(String id) {
        ClusterStore.Cluster c = cluster(id);
        // A new token or a cluster connected again, possibly through another backend, needs a new connection.
        return open.compute(id, (key, old) -> old != null && old.cluster.equals(c) ? old
                : new Opened(c, c.source().equals(ClusterStore.KUBERNETES) ? kubernetes.connect(c) : sample.gateway(key))).gateway;
    }

    public void forget(String id) {
        open.remove(id);
        kubernetes.disconnect(id);
    }
}
