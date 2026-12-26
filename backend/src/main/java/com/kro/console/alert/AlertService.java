package com.kro.console.alert;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.Actor;
import com.kro.console.access.Person;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/** Alerts from every cluster, combined with what people did about them. */
@Service
public class AlertService {
    private static final Duration SILENCE = Duration.ofHours(2);
    private static final Duration REMEMBER = Duration.ofHours(24);
    private final ClusterRegistry registry;
    private final ClusterStore clusters;
    private final AccessPolicy policy;
    private final AuditLog audit;
    private final JdbcClient db;
    private final SettingsStore settings;
    private final Map<String, Map<String, Alert>> seen = new ConcurrentHashMap<>();

    public AlertService(ClusterRegistry registry, ClusterStore clusters, AccessPolicy policy, AuditLog audit, JdbcClient db, SettingsStore settings) {
        this.settings = settings;
        this.registry = registry;
        this.clusters = clusters;
        this.policy = policy;
        this.audit = audit;
        this.db = db;
    }

    public record View(Alert alert, boolean mayChange) {}

    private record Handled(String state, String by, Instant at, Instant until) {}

    /** Every alert of one cluster. One that stops being reported stays listed as resolved for a day. */
    public List<Alert> ofCluster(String cluster) {
        Map<String, Alert> known = seen.computeIfAbsent(cluster, k -> new LinkedHashMap<>());
        Map<String, Handled> handled = handled();
        synchronized (known) {
            Map<String, Alert> now = new LinkedHashMap<>();
            Optional<Alert> token = expiringToken(registry.cluster(cluster));
            token.ifPresent(a -> now.put(a.id(), a));
            try {
                registry.gateway(cluster).alerts().forEach(a -> now.put(a.id(), a));
            } catch (RuntimeException e) {
                if (token.isEmpty()) {
                    throw e;
                }
            }
            known.replaceAll((id, a) -> now.containsKey(id) || !a.open() ? a : a.resolved(Instant.now()));
            known.putAll(now);
            known.values().removeIf(a -> !a.open() && a.endedAt().plus(REMEMBER).isBefore(Instant.now()));
            return known.values().stream().map(a -> {
                Handled h = handled.get(a.id());
                boolean applies = h != null && a.open() && !h.at.isBefore(a.since()) && (h.until == null || h.until.isAfter(Instant.now()));
                return applies ? a.withState(h.state, h.by, h.at) : a;
            }).toList();
        }
    }

    /** Starts early, two weeks ahead unless the settings say otherwise, so the token can be replaced before the cluster goes dark. */
    private Optional<Alert> expiringToken(ClusterStore.Cluster c) {
        Duration warning = Duration.ofDays(settings.limits().tokenDays());
        Instant end = c.tokenExpiresAt();
        if (end == null || end.minus(warning).isAfter(Instant.now())) {
            return Optional.empty();
        }
        boolean over = end.isBefore(Instant.now());
        long days = Duration.between(Instant.now(), end).toDays();
        Instant since = end.minus(warning);
        return Optional.of(new Alert("token-" + c.id() + "-" + end.getEpochSecond(), over || days < 2 ? "critical" : "warning", over ? "The cluster token has expired" : "The cluster token expires " + (days < 1 ? "today" : days == 1 ? "tomorrow" : "in " + days + " days"),
                "The console connects to " + c.id() + " with a service account token that ends on " + end.toString().substring(0, 10) + ".", c.id(), "", "ClusterTokenExpiring", List.of(), "firing",
                since.isBefore(c.credentialsAt()) ? c.credentialsAt() : since, null, null, null, null, "Create a new token, then choose Replace token in the cluster's menu.", "Open the cluster", List.of()));
    }

    private Map<String, Handled> handled() {
        Map<String, Handled> out = new LinkedHashMap<>();
        db.sql("select alert_id, state, changed_by, changed_at, until_at from alert_state").query(r -> {
            out.put(r.getString(1), new Handled(r.getString(2), r.getString(3), r.getTimestamp(4).toInstant(), r.getTimestamp(5) == null ? null : r.getTimestamp(5).toInstant()));
        });
        return out;
    }

    public List<View> visible(Person p) {
        List<View> out = new ArrayList<>();
        for (ClusterStore.Cluster c : registry.clusters()) {
            if (!policy.sees(p, c)) {
                continue;
            }
            try {
                ofCluster(c.id()).stream().filter(a -> policy.seesNamespace(p, c, a.namespace())).forEach(a -> out.add(new View(a, mayChange(p, c, a))));
            } catch (RuntimeException unreachable) {
                LoggerFactory.getLogger(AlertService.class).debug("No alerts from {}: {}", c.id(), unreachable.getMessage());
            }
        }
        return out;
    }

    private boolean mayChange(Person p, ClusterStore.Cluster c, Alert a) {
        String kind = a.target().isEmpty() ? "" : registry.gateway(c.id()).kind(a.target().getFirst()).map(k -> k.kind()).orElse("");
        String name = a.target().size() == 3 ? a.target().get(2) : "";
        return policy.can(p, "alerts", "", new Target(c.subscription(), c.id(), a.namespace(), kind, name, ""));
    }

    public Alert change(Actor a, String cluster, String id, boolean silence) {
        View v = visible(a.person()).stream().filter(x -> x.alert.id().equals(id) && x.alert.cluster().equals(cluster)).findFirst().orElseThrow(() -> ApiException.notFound("That alert is no longer listed."));
        Alert alert = v.alert;
        AuditEvent.Builder e = AuditEvent.by(a).on(cluster, alert.namespace(), "Alert", alert.rule());
        if (!v.mayChange) {
            audit.append(e.change("Tried to " + (silence ? "silence" : "acknowledge") + " alert").denied().build());
            throw ApiException.forbidden("You do not have permission to change this alert.");
        }
        if (!alert.open()) {
            throw ApiException.conflict("This alert is already resolved.");
        }
        Instant now = Instant.now();
        db.sql("delete from alert_state where alert_id = ?").param(id).update();
        db.sql("insert into alert_state (alert_id, state, changed_by, changed_at, until_at) values (?, ?, ?, ?, ?)").param(id).param(silence ? "silenced" : "acknowledged").param(a.person().name())
                .param(Timestamp.from(now)).param(silence ? Timestamp.from(now.plus(SILENCE)) : null).update();
        audit.append(e.change(silence ? "Silenced alert for 2 hours" : "Acknowledged alert").build());
        return alert.withState(silence ? "silenced" : "acknowledged", a.person().name(), now);
    }
}
