package com.kro.console.cluster;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.access.Person;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.support.ApiException;
import io.fabric8.kubernetes.client.KubernetesClientException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/** Every read and change of Kubernetes objects: check the permission, do it, record it. */
@Service
public class ResourceService {
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9]([-A-Za-z0-9_.:]*[A-Za-z0-9])?");
    private final ClusterRegistry registry;
    private final AccessPolicy policy;
    private final Guard guard;
    private final AuditLog audit;

    public ResourceService(ClusterRegistry registry, AccessPolicy policy, Guard guard, AuditLog audit) {
        this.registry = registry;
        this.policy = policy;
        this.guard = guard;
        this.audit = audit;
    }

    /** One object somebody is about to act on. */
    private record Subject(ClusterStore.Cluster cluster, ClusterGateway gateway, ResourceKind kind, Map<String, Object> object) {
        String path() {
            return kind.path(K8s.namespace(object), K8s.name(object));
        }

        String label() {
            return words(kind);
        }
    }

    static String words(ResourceKind kind) {
        return kind.kind().replaceAll("([a-z])([A-Z])", "$1 $2").toLowerCase(Locale.ROOT);
    }

    public ResourceKind kind(ClusterGateway gateway, String key) {
        return gateway.kind(key).orElseThrow(() -> ApiException.notFound("This cluster does not serve " + key + "."));
    }

    /** Names end up in API server paths, so anything that could change the path is refused. */
    private static String safe(String name) {
        if (name == null || !NAME.matcher(name).matches()) {
            throw ApiException.badRequest("“" + name + "” is not a valid name.");
        }
        return name;
    }

    private Subject find(Actor a, String cluster, String key, String ns, String name) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        ClusterGateway gateway = registry.gateway(cluster);
        ResourceKind kind = kind(gateway, key);
        if (kind.namespaced() == ns.isEmpty()) {
            throw ApiException.badRequest(kind.kind() + (kind.namespaced() ? " needs a namespace." : " is not namespaced."));
        }
        Map<String, Object> o = gateway.get(kind, ns.isEmpty() ? "" : safe(ns), safe(name)).orElse(null);
        if (o == null) {
            // Someone who may not look here gets the same refusal whether or not the object exists.
            guard.object(a, "view", c, kind, Map.of("metadata", Map.of("name", name, "namespace", ns)), "read", "view " + words(kind), "GET " + kind.path(ns, name));
            throw ApiException.notFound(kind.kind() + " " + name + " does not exist. It may have been deleted or replaced.");
        }
        return new Subject(c, gateway, kind, o);
    }

    private AuditEvent.Builder event(Actor a, Subject s) {
        return AuditEvent.by(a).on(s.cluster.id(), K8s.namespace(s.object), s.kind.kind(), K8s.name(s.object));
    }

    /** Checks the verb, runs the change and records both outcomes. A failure in the cluster is recorded too. */
    private <T> T change(Actor a, Subject s, String verb, String attempt, String past, String method, java.util.function.Supplier<T> work, java.util.function.UnaryOperator<AuditEvent.Builder> details) {
        String why = guard.object(a, verb, s.cluster, s.kind, s.object, "change", attempt, method + " " + s.path());
        T out;
        try {
            out = work.get();
        } catch (RuntimeException e) {
            audit.append(event(a, s).did("change", "Failed to " + attempt).request(method + " " + s.path()).note(String.valueOf(e.getMessage())).build());
            throw e;
        }
        audit.append(details.apply(event(a, s).change(past).request(method + " " + s.path()).note(why)).build());
        return out;
    }

    public List<Map<String, Object>> list(Actor a, String cluster, String key) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        ClusterGateway gateway = registry.gateway(cluster);
        ResourceKind kind = kind(gateway, key);
        List<Map<String, Object>> out = policy.visible(a.person(), c, kind, gateway.list(kind));
        audit.appendRead(AuditEvent.by(a).read("Listed " + kind.plural()).on(cluster, "", kind.kind(), "").request("GET " + kind.path(null, null)).build());
        return kind.is("Secret") ? out.stream().map(Secrets::masked).toList() : out;
    }

    /** For pages that combine several lists. Nothing is recorded here; the page records itself. */
    public List<Map<String, Object>> peek(Person p, ClusterStore.Cluster c, ClusterGateway gateway, String key) {
        try {
            return gateway.kind(key).map(k -> policy.visible(p, c, k, gateway.list(k))).orElse(List.of());
        } catch (KubernetesClientException e) {
            if (e.getCode() == 403) { // the cluster account may not list this kind; the rest of the page still works
                return List.of();
            }
            throw e;
        }
    }

    public Map<String, Object> get(Actor a, String cluster, String key, String ns, String name) {
        Subject s = find(a, cluster, key, ns, name);
        guard.object(a, "view", s.cluster, s.kind, s.object, "read", "view " + s.label(), "GET " + s.path());
        audit.appendRead(event(a, s).read("Viewed " + s.label()).request("GET " + s.path()).build());
        return Secrets.masked(s.object);
    }

    public Map<String, Object> create(Actor a, String cluster, String key, Map<String, Object> body, boolean dryRun) {
        ClusterStore.Cluster c = guard.cluster(a, cluster);
        ClusterGateway gateway = registry.gateway(cluster);
        ResourceKind kind = kind(gateway, key);
        sameKind(kind, body);
        Map<String, Object> o = K8s.copy(body);
        Map<String, Object> meta = K8s.child(o, "metadata");
        safe(K8s.name(o));
        if (kind.namespaced()) {
            meta.putIfAbsent("namespace", "default");
            safe(K8s.namespace(o));
        } else {
            meta.remove("namespace");
        }
        Subject s = new Subject(c, gateway, kind, o);
        if (dryRun) {
            guard.object(a, "create", c, kind, o, "change", "create " + s.label(), "POST " + s.path());
            return Secrets.masked(gateway.create(kind, o, true));
        }
        Map<String, Object> made = change(a, s, "create", "create " + s.label(), "Created " + s.label(), "POST", () -> gateway.create(kind, o, false), e -> Secrets.diff(e, null, o));
        return Secrets.masked(made);
    }

    public Map<String, Object> replace(Actor a, String cluster, String key, String ns, String name, Map<String, Object> body, boolean dryRun) {
        Subject s = find(a, cluster, key, ns, name);
        sameKind(s.kind, body);
        if (!K8s.name(body).equals(name) || !K8s.namespace(body).equals(ns)) {
            throw ApiException.badRequest("kind, name and namespace cannot change on an existing object.");
        }
        Map<String, Object> next = K8s.copy(body);
        String attempt = "edit " + s.label();
        guard.object(a, "edit", s.cluster, s.kind, s.object, "change", attempt, "PUT " + s.path());
        Secrets.restore(next, s.object);
        if (dryRun) {
            return Secrets.masked(s.gateway.replace(s.kind, next, true));
        }
        return Secrets.masked(change(a, s, "edit", attempt, "Edited " + s.label(), "PUT", () -> s.gateway.replace(s.kind, next, false), e -> Secrets.diff(e, s.object, next)));
    }

    private static void sameKind(ResourceKind kind, Map<String, Object> body) {
        if (!kind.kind().equals(body.get("kind")) || !kind.apiVersion().equals(body.get("apiVersion"))) {
            throw ApiException.badRequest("This manifest must have apiVersion " + kind.apiVersion() + " and kind " + kind.kind() + ".");
        }
    }

    public void delete(Actor a, String cluster, String key, String ns, String name) {
        Subject s = find(a, cluster, key, ns, name);
        change(a, s, "delete", "delete " + s.label(), "Deleted " + s.label(), "DELETE", () -> {
            s.gateway.delete(s.kind, ns, name);
            return null;
        }, e -> Secrets.diff(e, s.object, null));
    }

    /** Runs a named action and returns the sentence to show the person. */
    public String act(Actor a, String cluster, String key, String ns, String name, String action, Map<String, Object> options) {
        Subject s = find(a, cluster, key, ns, name);
        return switch (action) {
            case "scale" -> scale(a, s, K8s.number(options, -1, "replicas"));
            case "restart" -> {
                need(s.kind.workload(), s, "restarted");
                run(a, s, "restart", "restart " + s.label(), "Restarted " + s.label(), "PATCH", () -> s.gateway.restart(s.kind, ns, name));
                yield "Rolling restart of " + name + " started";
            }
            case "rollback" -> rollback(a, s, K8s.text(options, "replicaSet"));
            case "cordon", "uncordon" -> {
                need(s.kind.is("Node"), s, "cordoned");
                boolean on = action.equals("cordon");
                run(a, s, "edit", action + " node", on ? "Cordoned node" : "Uncordoned node", "PATCH", () -> s.gateway.cordon(name, on));
                yield name + (on ? " takes no new pods" : " takes new pods again");
            }
            case "drain" -> {
                need(s.kind.is("Node"), s, "drained");
                run(a, s, "edit", "drain node", "Drained node", "POST", () -> s.gateway.drain(name));
                yield "Draining " + name + ". Pods are moving to other nodes.";
            }
            case "suspend", "resume" -> {
                need(s.kind.is("CronJob"), s, "suspended");
                boolean on = action.equals("suspend");
                run(a, s, "edit", action + " cron job", on ? "Suspended cron job" : "Resumed cron job", "PATCH", () -> s.gateway.edit(s.kind, ns, name, o -> K8s.child(o, "spec").put("suspend", on)));
                yield name + (on ? " is suspended" : " runs on schedule again");
            }
            case "trigger" -> {
                need(s.kind.is("CronJob"), s, "run now");
                run(a, s, "create", "trigger cron job", "Triggered cron job", "POST", () -> s.gateway.trigger(ns, name));
                yield "Started a job from " + name;
            }
            default -> throw ApiException.badRequest("There is no action called " + action + ".");
        };
    }

    /** A change of any part of an object, recorded with the difference. change may refuse by throwing, for example when the object is not what it was. */
    public void adjust(Actor a, String cluster, String key, String ns, String name, String verb, String attempt, String past, Consumer<Map<String, Object>> change) {
        Subject s = find(a, cluster, key, ns, name);
        change(a, s, verb, attempt, past, "PUT", () -> s.gateway.edit(s.kind, ns, name, change), e -> difference(e, s.object, change));
    }

    /** The same without asking for permission. Only for changes that a policy its owner was allowed to make has promised. */
    public void adjustByPolicy(Actor a, String cluster, String key, String ns, String name, String past, String note, Consumer<Map<String, Object>> change) {
        ClusterGateway gateway = registry.gateway(cluster);
        ResourceKind kind = kind(gateway, key);
        Map<String, Object> before = gateway.get(kind, ns, name).orElseThrow(() -> ApiException.notFound(name + " does not exist any more."));
        Subject s = new Subject(registry.cluster(cluster), gateway, kind, before);
        gateway.edit(kind, ns, name, change);
        audit.append(difference(event(a, s).change(past).request("PUT " + s.path()).note(note), before, change).build());
    }

    private static AuditEvent.Builder difference(AuditEvent.Builder e, Map<String, Object> before, Consumer<Map<String, Object>> change) {
        Map<String, Object> after = K8s.copy(before);
        change.accept(after);
        return Secrets.diff(e, before, after);
    }

    private void run(Actor a, Subject s, String verb, String attempt, String past, String method, Runnable work) {
        change(a, s, verb, attempt, past, method, () -> {
            work.run();
            return null;
        }, e -> e);
    }

    private static void need(boolean supported, Subject s, String what) {
        if (!supported) {
            throw ApiException.badRequest(s.kind.kind() + " objects cannot be " + what + ".");
        }
    }

    private String scale(Actor a, Subject s, int replicas) {
        need(s.kind.is("Deployment") || s.kind.is("StatefulSet") || s.kind.is("ReplicaSet"), s, "scaled");
        if (replicas < 0 || replicas > 1000) {
            throw ApiException.badRequest("Replicas must be a whole number from 0 to 1000.");
        }
        int before = K8s.number(s.object, 1, "spec", "replicas");
        change(a, s, "scale", "scale " + s.label(), "Scaled " + s.label() + " from " + before + " to " + replicas, "PATCH",
                () -> s.gateway.edit(s.kind, K8s.namespace(s.object), K8s.name(s.object), o -> K8s.child(o, "spec").put("replicas", replicas)),
                e -> e.diff("spec:\n  replicas: " + before + "\n", "spec:\n  replicas: " + replicas + "\n"));
        return "Scaling " + K8s.name(s.object) + " from " + before + " to " + replicas;
    }

    /** Puts the pod template of an earlier replica set back on the deployment, like kubectl rollout undo. */
    private String rollback(Actor a, Subject s, String replicaSet) {
        need(s.kind.is("Deployment"), s, "rolled back");
        String ns = K8s.namespace(s.object);
        Map<String, Object> old = s.gateway.get(s.gateway.builtIn("replicasets"), ns, safe(replicaSet))
                .filter(rs -> K8s.text(rs, "metadata", "ownerReferences", 0, "uid").equals(K8s.uid(s.object)))
                .orElseThrow(() -> ApiException.notFound("That revision no longer exists."));
        Map<String, Object> template = K8s.copy(K8s.map(old, "spec", "template"));
        K8s.map(template, "metadata", "labels").remove("pod-template-hash");
        Map<String, Object> next = new LinkedHashMap<>(s.object);
        next.put("spec", new LinkedHashMap<>(K8s.map(s.object, "spec")));
        K8s.child(next, "spec").put("template", template);
        change(a, s, "edit", "roll back deployment", "Rolled back deployment to " + replicaSet, "PUT",
                () -> s.gateway.edit(s.kind, ns, K8s.name(s.object), o -> K8s.child(o, "spec").put("template", template)), e -> Secrets.diff(e, s.object, next));
        return "Rolling " + K8s.name(s.object) + " back to " + replicaSet;
    }

    public String reveal(Actor a, String cluster, String ns, String name, String field) {
        Subject s = find(a, cluster, "secrets", ns, name);
        guard.object(a, "view", s.cluster, s.kind, s.object, "read", "reveal secret value " + field, "GET " + s.path());
        Object value = K8s.map(s.object, "data").get(field);
        if (value == null) {
            throw ApiException.notFound("This secret has no value called " + field + ".");
        }
        audit.append(event(a, s).read("Revealed secret value " + field).request("GET " + s.path()).build());
        return Secrets.decode(value);
    }

    /** Pods whose logs may be read. Used when a log window opens. */
    public ClusterGateway openLogs(Actor a, String cluster, String ns, List<String> pods) {
        ClusterGateway gateway = null;
        for (String pod : pods) {
            Subject s = find(a, cluster, "pods", ns, pod);
            guard.object(a, "logs", s.cluster, s.kind, s.object, "session", "view logs", "GET " + s.path() + "/log");
            gateway = s.gateway;
        }
        audit.appendRead(AuditEvent.by(a).session("Viewed logs").on(cluster, ns, "Pod", pods.size() == 1 ? pods.getFirst() : pods.size() + " pods").request("GET /api/v1/namespaces/" + ns + "/pods/log").build());
        return gateway;
    }

    public ClusterGateway openShell(Actor a, String cluster, String ns, String pod, String container) {
        Subject s = find(a, cluster, "pods", ns, pod);
        String request = "POST " + s.path() + "/exec?container=" + container;
        String why = guard.object(a, "exec", s.cluster, s.kind, s.object, "session", "open shell", request);
        audit.append(event(a, s).session("Opened shell").request(request).note(why).build());
        return s.gateway;
    }

    /** Asked again while a shell is open, so revoking a grant ends it. */
    public boolean mayStillExec(Actor a, String cluster, String ns, String pod) {
        try {
            ClusterStore.Cluster c = registry.cluster(cluster);
            ClusterGateway gateway = registry.gateway(cluster);
            ResourceKind pods = gateway.builtIn("pods");
            return gateway.get(pods, ns, pod).filter(o -> policy.can(a.person(), "exec", pods.permissionGroup(), policy.target(c, pods, o))).isPresent();
        } catch (RuntimeException e) {
            return false;
        }
    }

    public void closedShell(Actor a, String cluster, String ns, String pod, Instant opened) {
        audit.append(AuditEvent.by(a).session("Closed shell").on(cluster, ns, "Pod", pod).note("Open for " + java.time.Duration.between(opened, Instant.now()).toSeconds() + " seconds").build());
    }
}
