package com.kro.console.access;

import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.support.ApiException;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Checks a permission and records the attempt when it is refused. */
@Component
public class Guard {
    private final AccessPolicy policy;
    private final AuditLog audit;
    private final ClusterRegistry registry;

    public Guard(AccessPolicy policy, AuditLog audit, ClusterRegistry registry) {
        this.policy = policy;
        this.audit = audit;
        this.registry = registry;
    }

    public ClusterStore.Cluster cluster(Actor a, String id) {
        ClusterStore.Cluster c = registry.cluster(id);
        if (!policy.sees(a.person(), c)) {
            audit.appendRead(AuditEvent.by(a).read("Tried to open cluster").denied().on(id, "", "", "").note("No grant covers this cluster.").build());
            throw ApiException.forbidden("Your grants do not include " + id + ".");
        }
        return c;
    }

    /** attempt completes the sentence "Tried to ...". Returns why it was allowed. */
    public String object(Actor a, String verb, ClusterStore.Cluster c, ResourceKind kind, Map<String, Object> o, String type, String attempt, String request) {
        AccessPolicy.Decision d = policy.decide(a.person(), verb, kind.permissionGroup(), policy.target(c, kind, o));
        if (d.allowed()) {
            return d.explain();
        }
        AuditEvent e = AuditEvent.by(a).did(type, "Tried to " + attempt).denied().on(c.id(), K8s.namespace(o), kind.kind(), K8s.name(o)).request(request)
                .note("No grant allows " + verb + " on " + Role.GROUP_NAMES.get(kind.permissionGroup()) + " at this scope.").build();
        if (type.equals("read")) {
            audit.appendRead(e);
        } else {
            audit.append(e);
        }
        String where = K8s.namespace(o).isEmpty() ? c.id() : K8s.namespace(o) + " on " + c.id();
        throw ApiException.forbidden(a.person().name() + " does not have “" + verb + "” on " + kind.kind() + " in " + where + ".");
    }

    public void platform(Actor a, String verb, Target target, String attempt) {
        if (!policy.can(a.person(), verb, "", target)) {
            audit.append(AuditEvent.by(a).access("Tried to " + attempt).denied().on(target.cluster(), target.ns(), target.kind(), target.name()).note("No grant includes this permission at this scope.").build());
            throw ApiException.forbidden("You do not have permission to " + attempt + ".");
        }
    }

    /** For reading pages that need a platform permission in at least one place. */
    public void platformSomewhere(Actor a, String verb, String attempt) {
        if (!policy.hasSomewhere(a.person(), verb)) {
            audit.appendRead(AuditEvent.by(a).read("Tried to " + attempt).denied().build());
            throw ApiException.forbidden("You do not have permission to " + attempt + ".");
        }
    }
}
