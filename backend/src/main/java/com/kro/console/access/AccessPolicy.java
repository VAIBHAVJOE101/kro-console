package com.kro.console.access;

import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Decides what a person may do. Grants add up, and whatever no grant allows is denied. */
@Component
public class AccessPolicy {
    private final AccessStore store;
    private final ClusterStore clusters;

    public AccessPolicy(AccessStore store, ClusterStore clusters) {
        this.store = store;
        this.clusters = clusters;
    }

    public record Step(Grant grant, Role role, boolean covers, boolean allows) {}

    public record Decision(boolean allowed, Step by, List<Step> steps) {
        public String explain() {
            return allowed ? "Allowed by " + by.role.name() + " at " + by.grant.scope().level() + " level" : "No grant allows this at this scope.";
        }
    }

    public List<Grant> grantsOf(Person p) {
        return store.grants().stream().filter(g -> g.appliesTo(p)).toList();
    }

    public Decision decide(Person p, String verb, String group, Target target) {
        List<Step> steps = new ArrayList<>();
        Step by = null;
        for (Grant g : grantsOf(p)) {
            Role role = store.role(g.role()).orElse(null);
            if (role == null) {
                continue;
            }
            Step step = new Step(g, role, g.scope().covers(target), role.allows(verb, group));
            steps.add(step);
            if (by == null && step.covers && step.allows) {
                by = step;
            }
        }
        return new Decision(by != null, by, steps);
    }

    public boolean can(Person p, String verb, String group, Target target) {
        return decide(p, verb, group, target).allowed;
    }

    /** True when any grant carries the platform permission, whatever its scope. */
    public boolean hasSomewhere(Person p, String platformVerb) {
        return grantsOf(p).stream().anyMatch(g -> store.role(g.role()).filter(r -> r.platform().contains(platformVerb)).isPresent());
    }

    public boolean sees(Person p, ClusterStore.Cluster c) {
        return grantsOf(p).stream().anyMatch(g -> g.scope().touches(c.subscription(), c.id()));
    }

    /** Things that belong to a namespace, such as alerts and audit entries. An empty namespace means the cluster itself. */
    public boolean seesNamespace(Person p, ClusterStore.Cluster c, String ns) {
        return grantsOf(p).stream().anyMatch(g -> g.scope().touches(c.subscription(), c.id()) && (ns.isEmpty() || g.scope().ns().isEmpty() || g.scope().ns().equals(ns)));
    }

    public Target target(String cluster, ResourceKind kind, String ns, String name) {
        String sub = clusters.cluster(cluster).map(ClusterStore.Cluster::subscription).orElse("?");
        return new Target(sub, cluster, kind.is("Namespace") ? name : ns, kind.kind(), name, "");
    }

    public Target target(ClusterStore.Cluster c, ResourceKind kind, Map<String, Object> o) {
        String ns = kind.is("Namespace") ? K8s.name(o) : K8s.namespace(o);
        if (kind.is("Event")) { // an event is visible to whoever may see the object it is about
            String about = K8s.text(o, "involvedObject", "kind");
            String name = K8s.text(o, "involvedObject", "name");
            return new Target(c.subscription(), c.id(), ns, about, name, about.equals("Pod") ? name.replaceFirst("(-[a-z0-9]{6,10})?-[a-z0-9]+$", "") : "");
        }
        return new Target(c.subscription(), c.id(), ns, kind.kind(), K8s.name(o), kind.is("Pod") ? K8s.ownerName(o) : "");
    }

    public List<Map<String, Object>> visible(Person p, ClusterStore.Cluster c, ResourceKind kind, List<Map<String, Object>> objects) {
        if (seesAll(p, c, kind)) {
            return objects;
        }
        List<Scope> scopes = grantsOf(p).stream().filter(g -> store.role(g.role()).filter(r -> r.allows("view", kind.permissionGroup())).isPresent()).map(Grant::scope)
                .filter(s -> s.touches(c.subscription(), c.id())).toList();
        return scopes.isEmpty() ? List.of() : objects.stream().filter(o -> {
            Target t = target(c, kind, o);
            return scopes.stream().anyMatch(s -> s.covers(t));
        }).toList();
    }

    public boolean seesAll(Person p, ClusterStore.Cluster c, ResourceKind kind) {
        return can(p, "view", kind.permissionGroup(), new Target(c.subscription(), c.id(), "", "", "", ""));
    }
}
