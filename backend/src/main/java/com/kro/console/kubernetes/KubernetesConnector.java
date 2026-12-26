package com.kro.console.kubernetes;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.support.ApiException;
import com.kro.console.support.KroProperties;
import com.kro.console.support.SecretBox;
import io.fabric8.kubernetes.client.Config;
import io.fabric8.kubernetes.client.ConfigBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.KubernetesClientBuilder;
import io.fabric8.kubernetes.client.KubernetesClientException;
import jakarta.annotation.PreDestroy;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeoutException;
import javax.net.ssl.SSLException;
import org.springframework.stereotype.Component;

/** Opens and tests connections to real clusters, by address and token or by a kubeconfig context. */
@Component
public class KubernetesConnector {
    private final Kubeconfig kubeconfig;
    private final KroProperties properties;
    private final ClusterStore store;
    private final SecretBox secrets;
    private final Map<String, KubernetesClient> clients = new ConcurrentHashMap<>();

    public KubernetesConnector(Kubeconfig kubeconfig, KroProperties properties, ClusterStore store, SecretBox secrets) {
        this.kubeconfig = kubeconfig;
        this.properties = properties;
        this.store = store;
        this.secrets = secrets;
    }

    /** server, token and certificate, or only a context. */
    public record Way(String server, String token, String certificate, String context) {
        @Override
        public String toString() { // never the token, wherever this ends up
            return server == null ? "context " + context : server;
        }
    }

    public record Permission(String name, boolean allowed) {}

    public record Probe(String version, int kinds, int customKinds, int nodes, boolean metrics, String account, Instant expiresAt, List<Permission> permissions) {}

    public ClusterGateway connect(ClusterStore.Cluster c) {
        Way way = new Way(null, null, null, c.context());
        if (c.apiServer() != null) {
            ClusterStore.Credentials saved = store.credentials(c.id());
            way = new Way(c.apiServer(), secrets.open(saved.tokenSealed(), c.id()), saved.certificate(), null);
        }
        KubernetesClient client = client(way);
        KubernetesClient before = clients.put(c.id(), client);
        if (before != null) {
            before.close();
        }
        return new KubernetesGateway(c.id(), client, c.prometheusUrl(), properties.prometheus().queries());
    }

    private KubernetesClient client(Way way) {
        Config config;
        if (way.server == null) {
            config = kubeconfig.config(way.context);
        } else {
            ConfigBuilder b = new ConfigBuilder().withAutoConfigure(false).withMasterUrl(way.server).withOauthToken(way.token);
            if (way.certificate != null) {
                b.withCaCertData(Base64.getEncoder().encodeToString(way.certificate.getBytes(StandardCharsets.UTF_8)));
            }
            config = b.build();
        }
        config.setConnectionTimeout(5000);
        config.setRequestTimeout(15000);
        config.setRequestRetryBackoffLimit(1);
        return new KubernetesClientBuilder().withConfig(config).build();
    }

    /** Tries a connection before anything is saved, and says what is missing in words a person can act on. */
    public Probe probe(Way way) {
        if (way.server == null && kubeconfig.contexts().stream().noneMatch(c -> c.name().equals(way.context))) {
            throw ApiException.notFound("The backend's kubeconfig has no context called " + way.context + ".");
        }
        try (KubernetesClient client = client(way)) {
            KubernetesGateway g = new KubernetesGateway("test", client, null, Map.of());
            // Asked first, because /version may answer without checking the token.
            boolean pods = g.allowed("list", "", "pods", "");
            boolean nodes = g.allowed("list", "", "nodes", "");
            boolean namespaces = g.allowed("list", "", "namespaces", "");
            if (!pods || !nodes || !namespaces) {
                String missing = String.join(", ", java.util.stream.Stream.of(pods ? "" : "pods", nodes ? "" : "nodes", namespaces ? "" : "namespaces").filter(s -> !s.isEmpty()).toList());
                throw ApiException.badRequest("Connected, but this account may not list " + missing + " across the cluster. Bind it to a cluster role that includes them.");
            }
            List<Permission> permissions = List.of(
                    new Permission("View all resources", g.allowed("list", "*", "*", "")),
                    new Permission("Read logs", g.allowed("get", "", "pods", "log")),
                    new Permission("Open shells", g.allowed("create", "", "pods", "exec")),
                    new Permission("Change workloads", g.allowed("update", "apps", "deployments", "")),
                    new Permission("Delete workloads", g.allowed("delete", "apps", "deployments", "")),
                    new Permission("Read secrets", g.allowed("list", "", "secrets", "")));
            List<ResourceKind> kinds = g.kinds();
            ApiServer.TokenFacts facts = way.token == null ? new ApiServer.TokenFacts(null, null) : ApiServer.facts(way.token);
            return new Probe(g.version(), kinds.size(), (int) kinds.stream().filter(k -> k.category().equals("Custom resources")).count(), g.list(g.builtIn("nodes")).size(), !g.nodeUsage().isEmpty(),
                    facts.account(), facts.expiresAt(), permissions);
        } catch (ApiException e) {
            throw e;
        } catch (RuntimeException e) {
            throw ApiException.badRequest(explain(e));
        }
    }

    private static String explain(RuntimeException e) {
        if (e instanceof KubernetesClientException k && k.getCode() == 401) {
            return "The API server did not accept this token. Check that it was copied whole and has not been revoked.";
        }
        if (e instanceof KubernetesClientException k && k.getCode() >= 300) {
            return "The API server answered with status " + k.getCode() + ". Check that the address is a Kubernetes API server.";
        }
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof SSLException || t instanceof java.security.cert.CertificateException) {
                return "The API server's certificate is not trusted. Paste the cluster's CA certificate, and check that the address is one the certificate covers.";
            }
            if (t instanceof SocketTimeoutException || t instanceof HttpTimeoutException || t instanceof TimeoutException || String.valueOf(t.getMessage()).contains("timed out")) {
                return "The API server did not answer in time. Check firewalls and private endpoints between the backend and the cluster.";
            }
            if (t instanceof ConnectException) {
                return "Nothing is listening at this address. Check the host and port.";
            }
        }
        return "Could not connect. Check the address, and that the backend can reach the cluster's network.";
    }

    public void disconnect(String id) {
        KubernetesClient client = clients.remove(id);
        if (client != null) {
            client.close();
        }
    }

    @PreDestroy
    void closeAll() {
        clients.values().forEach(KubernetesClient::close);
    }
}
