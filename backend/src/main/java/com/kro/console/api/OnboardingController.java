package com.kro.console.api;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Grant;
import com.kro.console.access.Guard;
import com.kro.console.access.Role;
import com.kro.console.access.Scope;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.K8s;
import com.kro.console.kubernetes.ApiServer;
import com.kro.console.kubernetes.Kubeconfig;
import com.kro.console.kubernetes.KubernetesConnector;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.optimize.Optimizer;
import com.kro.console.sample.SampleEstate;
import com.kro.console.sample.SampleSeeder;
import com.kro.console.support.ApiException;
import com.kro.console.support.SecretBox;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Connecting and disconnecting clusters. Real ones come by address and token, or from a kubeconfig on the backend's machine. */
@RestController
@RequestMapping("/api")
class OnboardingController {
    private final Guard guard;
    private final AuditLog audit;
    private final ClusterStore clusters;
    private final ClusterRegistry registry;
    private final AccessStore access;
    private final Kubeconfig kubeconfig;
    private final KubernetesConnector connector;
    private final SampleEstate sample;
    private final ApiServer servers;
    private final SecretBox secrets;
    private final Notifier notifier;
    private final Optimizer optimizer;

    OnboardingController(Guard guard, AuditLog audit, ClusterStore clusters, ClusterRegistry registry, AccessStore access, Kubeconfig kubeconfig, KubernetesConnector connector, ObjectProvider<SampleEstate> sample, ApiServer servers, SecretBox secrets, Notifier notifier, Optimizer optimizer) {
        this.optimizer = optimizer;
        this.notifier = notifier;
        this.servers = servers;
        this.secrets = secrets;
        this.guard = guard;
        this.audit = audit;
        this.clusters = clusters;
        this.registry = registry;
        this.access = access;
        this.kubeconfig = kubeconfig;
        this.connector = connector;
        this.sample = sample.getIfAvailable();
    }

    record SampleCluster(String id, String environment, String region, String version, int nodes, boolean tooOld) {}

    record SampleSubscription(String id, String name, String reference, boolean linked, List<SampleCluster> clusters) {}

    record Context(String name, String cluster, String server, String connectedAs) {}

    record Sources(List<SampleSubscription> sample, List<Context> contexts, List<ClusterStore.Subscription> subscriptions, List<String> groups, List<Role> roles, boolean tokens) {}

    @GetMapping("/onboarding")
    Sources sources(Actor a) {
        guard.platformSomewhere(a, "onboard", "onboard clusters");
        List<ClusterStore.Subscription> linked = clusters.subscriptions();
        List<SampleSubscription> offered = sample == null ? List.of() : sample.section("discoverable").stream().map(s -> new SampleSubscription(K8s.text(s, "id"), K8s.text(s, "name"), K8s.text(s, "ref"),
                linked.stream().anyMatch(x -> x.id().equals(s.get("id"))), K8s.list(s, "clusters").stream().map(c -> new SampleCluster(K8s.text(c, "id"), K8s.text(c, "env"), K8s.text(c, "region"), K8s.text(c, "ver"),
                K8s.map(c, "pools").values().stream().mapToInt(n -> ((Number) n).intValue()).sum(), c.get("old") != null)).toList())).toList();
        List<ClusterStore.Cluster> connected = clusters.clusters();
        List<Context> contexts = kubeconfig.contexts().stream().map(c -> new Context(c.name(), c.cluster(), c.server(),
                connected.stream().filter(x -> c.name().equals(x.context())).map(ClusterStore.Cluster::id).findFirst().orElse(null))).toList();
        List<String> groups = access.people().stream().flatMap(p -> p.groups().stream()).distinct().sorted().toList();
        return new Sources(offered, contexts, linked, groups, access.roles().stream().filter(r -> !r.id().equals(Role.ADMIN)).toList(), secrets.ready());
    }

    record SampleRequest(@NotBlank String subscription, @NotEmpty List<String> clusters, String group, String role) {}

    record Connected(List<String> clusters) {}

    @PostMapping("/onboarding/sample")
    @ResponseStatus(HttpStatus.CREATED)
    synchronized Connected connectSample(Actor a, @Valid @RequestBody SampleRequest body) {
        Map<String, Object> found = sample == null ? null : sample.section("discoverable").stream().filter(s -> body.subscription.equals(s.get("id"))).findFirst().orElse(null);
        if (found == null) {
            throw ApiException.notFound("There is no such sample subscription.");
        }
        guard.platform(a, "onboard", Target.PLATFORM, "link " + K8s.text(found, "name"));
        if (clusters.subscriptions().stream().anyMatch(s -> s.id().equals(body.subscription))) {
            throw ApiException.conflict("This subscription is already linked.");
        }
        List<Map<String, Object>> chosen = K8s.list(found, "clusters").stream().filter(c -> body.clusters.contains(c.get("id"))).toList();
        if (chosen.isEmpty() || chosen.stream().anyMatch(c -> c.get("old") != null)) {
            throw ApiException.badRequest("Choose clusters that run a supported version.");
        }
        checkGrant(a, body.group, body.role, new Scope(body.subscription, "", "", "", ""));
        ClusterStore.Subscription s = SampleSeeder.subscription(found);
        clusters.add(new ClusterStore.Subscription(s.id(), s.tenant(), s.name(), s.reference(), s.owner(), s.budget(), s.spend(), Instant.now()));
        audit.append(AuditEvent.by(a).change("Linked subscription").on("", "", "Subscription", s.name()).build());
        for (Map<String, Object> c : chosen) {
            ClusterStore.Cluster made = SampleSeeder.cluster(c);
            clusters.add(new ClusterStore.Cluster(made.id(), s.id(), made.environment(), made.region(), made.source(), null, null, Instant.now()));
            audit.append(AuditEvent.by(a).change("Connected cluster").on(made.id(), "", "", "").build());
        }
        grant(a, body.group, body.role, new Scope(s.id(), "", "", "", ""));
        connected(a, "Connected " + s.name());
        return new Connected(chosen.stream().map(c -> K8s.text(c, "id")).toList());
    }

    /** Either a kubeconfig context, or a server with a token. */
    record WayRequest(String context, String server, String token, @Size(max = 100_000) String certificate) {
        @Override
        public String toString() { // request bodies end up in debug logs
            return "WayRequest";
        }
    }

    private KubernetesConnector.Way way(String context, String server, String token, String certificate) {
        if (server == null || server.isBlank()) {
            if (context == null || context.isBlank()) {
                throw ApiException.badRequest("Enter the API server address and a token.");
            }
            return new KubernetesConnector.Way(null, null, null, context);
        }
        return new KubernetesConnector.Way(servers.address(server), servers.token(token), servers.certificate(certificate), null);
    }

    /** Tries the connection before anything is saved. */
    @PostMapping("/onboarding/test")
    KubernetesConnector.Probe test(Actor a, @Valid @RequestBody WayRequest body) {
        guard.platform(a, "onboard", Target.PLATFORM, "test a cluster connection");
        KubernetesConnector.Way way = way(body.context, body.server, body.token, body.certificate);
        audit.append(AuditEvent.by(a).read("Tested a cluster connection").note(way.toString()).build());
        return connector.probe(way);
    }

    record TokenRequest(String token, @Size(max = 100_000) String certificate) {
        @Override
        public String toString() {
            return "TokenRequest";
        }
    }

    /** Replaces the token. It is tested first, so a bad one never cuts off a working cluster. */
    @PutMapping("/clusters/{cluster}/credentials")
    KubernetesConnector.Probe replaceToken(Actor a, @PathVariable String cluster, @Valid @RequestBody TokenRequest body) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        guard.platform(a, "onboard", Target.PLATFORM, "replace the token of " + cluster);
        if (c.apiServer() == null) {
            throw ApiException.conflict("This cluster was not connected with a token.");
        }
        String certificate = body.certificate == null || body.certificate.isBlank() ? clusters.credentials(cluster).certificate() : servers.certificate(body.certificate);
        KubernetesConnector.Way way = new KubernetesConnector.Way(servers.address(c.apiServer()), servers.token(body.token), certificate, null);
        KubernetesConnector.Probe probe = connector.probe(way);
        saveToken(cluster, way, probe);
        audit.append(AuditEvent.by(a).change("Replaced cluster token").on(cluster, "", "", "").note(describe(probe)).build());
        return probe;
    }

    private void saveToken(String cluster, KubernetesConnector.Way way, KubernetesConnector.Probe probe) {
        clusters.saveCredentials(cluster, new ClusterStore.Credentials(way.certificate(), secrets.seal(way.token(), cluster)), probe.account(), probe.expiresAt());
    }

    private static String describe(KubernetesConnector.Probe p) {
        return "account " + (p.account() == null ? "unknown" : p.account()) + (p.expiresAt() == null ? ", no expiry" : ", expires " + p.expiresAt());
    }

    record KubernetesRequest(String context, String server, String token, @Size(max = 100_000) String certificate, @NotBlank @Pattern(regexp = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", message = "must be lowercase letters, digits and dashes") String id,
                             @Pattern(regexp = "prod|staging|dev") String environment, @Size(max = 100) String region, String subscription, @Size(max = 200) String newSubscription,
                             @Pattern(regexp = "|https?://.+") @Size(max = 500) String prometheusUrl, String group, String role) {
        @Override
        public String toString() {
            return "KubernetesRequest[" + id + "]";
        }
    }

    @PostMapping("/onboarding/kubernetes")
    @ResponseStatus(HttpStatus.CREATED)
    synchronized Connected connectKubernetes(Actor a, @Valid @RequestBody KubernetesRequest body) {
        guard.platform(a, "onboard", Target.PLATFORM, "connect " + body.id);
        if (clusters.cluster(body.id).isPresent()) {
            throw ApiException.conflict("A cluster called " + body.id + " is already connected.");
        }
        String prometheus = ApiServer.prometheus(body.prometheusUrl);
        KubernetesConnector.Way way = way(body.context, body.server, body.token, body.certificate);
        if (way.token() != null) {
            secrets.seal("", body.id); // says so now if there is no key, before anything is saved
        }
        KubernetesConnector.Probe probe = connector.probe(way);
        boolean fresh = body.subscription == null || body.subscription.isBlank();
        String subscription = fresh ? "sub-" + UUID.randomUUID().toString().substring(0, 8) : body.subscription;
        checkGrant(a, body.group, body.role, new Scope(subscription, body.id, "", "", ""));
        if (fresh) {
            if (clusters.tenants().stream().noneMatch(t -> t.id().equals("own"))) {
                clusters.add(new ClusterStore.Tenant("own", "My organization", null));
            }
            String name = body.newSubscription == null || body.newSubscription.isBlank() ? "My clusters" : body.newSubscription.trim();
            clusters.add(new ClusterStore.Subscription(subscription, "own", name, null, a.person().name(), null, null, Instant.now()));
            audit.append(AuditEvent.by(a).change("Added subscription").on("", "", "Subscription", name).build());
        } else if (clusters.subscriptions().stream().noneMatch(s -> s.id().equals(subscription))) {
            throw ApiException.badRequest("There is no such subscription.");
        }
        clusters.add(new ClusterStore.Cluster(body.id, subscription, body.environment == null ? "dev" : body.environment, body.region, ClusterStore.KUBERNETES, way.context(), prometheus, Instant.now(), way.server(), null, null, null));
        if (way.token() != null) {
            saveToken(body.id, way, probe);
        }
        audit.append(AuditEvent.by(a).change("Connected cluster").on(body.id, "", "", "").note(way + (way.token() == null ? "" : ", " + describe(probe))).build());
        grant(a, body.group, body.role, new Scope(subscription, body.id, "", "", ""));
        connected(a, "Connected cluster " + body.id);
        return new Connected(List.of(body.id));
    }

    private void connected(Actor a, String what) {
        notifier.send(Notifier.CHANGES, new Message(what, "", Map.of("By", a.real().name()), "/clusters"));
    }

    private void checkGrant(Actor a, String group, String role, Scope scope) {
        if (group == null || group.isBlank()) {
            return;
        }
        access.role(String.valueOf(role)).orElseThrow(() -> ApiException.badRequest("There is no such role."));
        guard.platform(a, "iam", new Target(scope.sub(), scope.cluster(), "", "", "", ""), "grant access to " + group);
    }

    private void grant(Actor a, String group, String role, Scope scope) {
        if (group == null || group.isBlank()) {
            return;
        }
        access.add(new Grant(UUID.randomUUID().toString(), "group:" + group, role, scope, a.person().name(), Instant.now(), null));
        audit.append(AuditEvent.by(a).access("Granted " + access.role(role).map(Role::name).orElse(role) + " to " + group).on(scope.cluster(), "", "", "").note(scope.describe()).build());
    }

    @DeleteMapping("/clusters/{cluster}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disconnect(Actor a, @PathVariable String cluster) {
        guard.cluster(a, cluster);
        guard.platform(a, "onboard", Target.PLATFORM, "disconnect " + cluster);
        String note = "";
        try {
            optimizer.wakeAll(cluster);
        } catch (RuntimeException e) { // a cluster that is gone must still be removable
            note = "Workloads that sleep may stay at zero replicas, because the cluster did not answer. ";
        }
        clusters.removeCluster(cluster);
        int grants = access.deleteGrantsOn(cluster);
        registry.forget(cluster);
        audit.append(AuditEvent.by(a).change("Disconnected cluster").on(cluster, "", "", "").note(note + (grants == 0 ? "" : grants + " grants removed")).build());
        connected(a, "Disconnected cluster " + cluster);
    }
}
