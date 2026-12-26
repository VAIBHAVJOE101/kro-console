package com.kro.console.notify;

import com.kro.console.alert.Alert;
import com.kro.console.alert.AlertService;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Announces new alerts, also while nobody has the console open. Alerts found in the same round go out as one message. */
@Component
public class AlertWatch {
    private static final Duration GONE = Duration.ofMinutes(15); // an alert that comes and goes is announced once
    private static final Duration REFRESH = Duration.ofMinutes(5);
    private final AlertService alerts;
    private final ClusterRegistry registry;
    private final Notifier notifier;
    private final JdbcClient db;

    AlertWatch(AlertService alerts, ClusterRegistry registry, Notifier notifier, JdbcClient db) {
        this.alerts = alerts;
        this.registry = registry;
        this.notifier = notifier;
        this.db = db;
    }

    @Scheduled(fixedDelay = 30_000, initialDelay = 20_000)
    public void look() {
        for (String severity : List.of(Notifier.CRITICAL, Notifier.WARNING)) {
            if (notifier.wanted(severity)) {
                announce(severity);
            }
        }
    }

    void announce(String severity) {
        List<Alert> fresh = new ArrayList<>();
        Instant now = Instant.now();
        for (ClusterStore.Cluster c : registry.clusters()) {
            try {
                for (Alert a : alerts.ofCluster(c.id())) {
                    if (!a.open() || !a.severity().equals(severity)) {
                        continue;
                    }
                    String id = c.id() + "/" + a.id();
                    boolean isNew = db.sql("insert into announced_alert (id, cluster, seen_at) values (?, ?, ?) on conflict do nothing").param(id).param(c.id()).param(Timestamp.from(now)).update() == 1;
                    if (isNew && a.state().equals("firing")) {
                        fresh.add(a);
                    } else if (!isNew) {
                        db.sql("update announced_alert set seen_at = ? where id = ? and seen_at < ?").param(Timestamp.from(now)).param(id).param(Timestamp.from(now.minus(REFRESH))).update();
                    }
                }
                // Only for clusters that answered: silence is not recovery.
                db.sql("delete from announced_alert where cluster = ? and seen_at < ?").param(c.id()).param(Timestamp.from(now.minus(GONE))).update();
            } catch (RuntimeException e) {
                LoggerFactory.getLogger(AlertWatch.class).debug("No alerts from {}: {}", c.id(), e.getMessage());
            }
        }
        if (!fresh.isEmpty()) {
            notifier.send(severity, message(severity, fresh));
        }
    }

    private static Message message(String severity, List<Alert> fresh) {
        if (fresh.size() == 1) {
            Alert a = fresh.getFirst();
            Map<String, String> facts = new LinkedHashMap<>();
            facts.put("Cluster", a.cluster());
            if (!a.namespace().isEmpty()) {
                facts.put("Namespace", a.namespace());
            }
            facts.put("What to do", a.advice() == null ? "Open the alert in the console." : a.advice());
            return new Message((severity.equals(Notifier.CRITICAL) ? "Critical: " : "Warning: ") + a.title(), a.summary() == null ? "" : a.summary(), facts, "/monitoring/alerts");
        }
        StringBuilder lines = new StringBuilder();
        fresh.stream().limit(10).forEach(a -> lines.append(a.title()).append(" (").append(a.cluster()).append(")\n"));
        if (fresh.size() > 10) {
            lines.append("And ").append(fresh.size() - 10).append(" more\n");
        }
        return new Message(fresh.size() + " new " + severity + " alerts", lines.toString().strip(), Map.of(), "/monitoring/alerts");
    }
}
