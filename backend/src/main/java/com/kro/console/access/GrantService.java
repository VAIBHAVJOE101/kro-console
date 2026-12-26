package com.kro.console.access;

import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.support.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;

/** Checks and creates grants, whether someone gives them directly or approves a request. */
@Service
public class GrantService {
    private final AccessStore store;
    private final Guard guard;
    private final AuditLog audit;
    private final ClusterStore clusters;
    private final Notifier notifier;

    public GrantService(AccessStore store, Guard guard, AuditLog audit, ClusterStore clusters, Notifier notifier) {
        this.store = store;
        this.guard = guard;
        this.audit = audit;
        this.clusters = clusters;
        this.notifier = notifier;
    }

    public Grant grant(Actor a, String who, String roleId, Scope wanted, Integer hours, String reason) {
        Role role = store.role(roleId).orElseThrow(() -> ApiException.badRequest("There is no such role."));
        Scope scope = checked(wanted);
        String name = nameOf(who);
        guard.platform(a, "iam", Target.of(scope), "grant " + role.name() + " to " + name);
        if (store.grants().stream().anyMatch(g -> g.who().equals(who) && g.role().equals(roleId) && g.scope().equals(scope))) {
            throw ApiException.conflict("This grant already exists.");
        }
        Instant now = Instant.now();
        Grant g = new Grant(UUID.randomUUID().toString(), who, role.id(), scope, a.person().name(), now, hours == null ? null : now.plus(Duration.ofHours(hours)));
        store.add(g);
        record(a, scope, "Granted " + role.name() + " to " + name + (hours == null ? "" : " for " + hours + (hours == 1 ? " hour" : " hours")), reason);
        return g;
    }

    public void revoke(Actor a, Grant g) {
        String text = store.role(g.role()).map(Role::name).orElse(g.role()) + " from " + (g.who().startsWith("user:") ? store.person(g.who().substring(5)).map(Person::name).orElse(g.who()) : g.who().substring(6));
        guard.platform(a, "iam", Target.of(g.scope()), "revoke " + text);
        store.deleteGrant(g.id());
        record(a, g.scope(), "Revoked " + text, null);
    }

    private void record(Actor a, Scope s, String text, String reason) {
        boolean why = reason != null && !reason.isBlank();
        audit.append(AuditEvent.by(a).access(text).on(s.cluster(), s.ns(), s.kind(), s.name()).note(s.describe() + (why ? ". " + reason.trim() : "")).build());
        Map<String, String> facts = new LinkedHashMap<>();
        facts.put("By", a.real().name());
        facts.put("Scope", describe(s));
        if (why) {
            facts.put("Reason", reason.trim());
        }
        notifier.send(Notifier.CHANGES, new Message(text, "", facts, "/access/grants"));
    }

    /** With the subscription's name instead of its id. */
    public String describe(Scope s) {
        String sub = clusters.subscriptions().stream().filter(x -> x.id().equals(s.sub())).map(ClusterStore.Subscription::name).findFirst().orElse(s.sub());
        return new Scope(sub, s.cluster(), s.ns(), s.kind(), s.name()).describe();
    }

    /** Each level needs the one above it, and the subscription always follows from the cluster. */
    public Scope checked(Scope s) {
        String sub = s.sub();
        if (!s.cluster().isEmpty()) {
            sub = clusters.cluster(s.cluster()).map(ClusterStore.Cluster::subscription).orElseThrow(() -> ApiException.badRequest("There is no cluster called " + s.cluster() + "."));
        } else if (!sub.isEmpty() && clusters.subscriptions().stream().noneMatch(x -> x.id().equals(s.sub()))) {
            throw ApiException.badRequest("There is no such subscription.");
        }
        if (!s.ns().isEmpty() && s.cluster().isEmpty() || !s.kind().isEmpty() && s.ns().isEmpty() || !s.name().isEmpty() && s.kind().isEmpty()) {
            throw ApiException.badRequest("A scope narrows step by step: subscription, cluster, namespace, kind, name.");
        }
        return new Scope(sub, s.cluster(), s.ns(), s.kind(), s.name());
    }

    private String nameOf(String who) {
        if (who.startsWith("group:") && who.length() > 6) {
            return who.substring(6);
        }
        if (who.startsWith("user:")) {
            return store.person(who.substring(5)).map(Person::name).orElseThrow(() -> ApiException.badRequest("There is no such person. They need to sign in once first."));
        }
        throw ApiException.badRequest("Choose a person or a group.");
    }
}
