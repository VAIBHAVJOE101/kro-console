package com.kro.console.optimize;

import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.YearMonth;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Says once a month when the clusters of a subscription cost more than its budget. */
@Component
public class BudgetWatch {
    private final ClusterStore store;
    private final ClusterRegistry registry;
    private final Analyzer analyzer;
    private final Notifier notifier;
    private final JdbcClient db;

    BudgetWatch(ClusterStore store, ClusterRegistry registry, Analyzer analyzer, Notifier notifier, JdbcClient db) {
        this.store = store;
        this.registry = registry;
        this.analyzer = analyzer;
        this.notifier = notifier;
        this.db = db;
    }

    @Scheduled(fixedDelay = 3_600_000, initialDelay = 120_000)
    public void look() {
        if (!notifier.wanted(Notifier.SAVINGS)) {
            return;
        }
        for (ClusterStore.Subscription s : store.subscriptions()) {
            if (s.budget() == null || s.budget() <= 0) {
                continue;
            }
            try {
                List<Analyzer.Analysis> all = registry.clusters().stream().filter(c -> c.subscription().equals(s.id())).map(c -> analyzer.of(c.id())).toList();
                double forecast = all.stream().mapToDouble(a -> a.nodes() + a.storage()).sum();
                if (forecast > s.budget() && db.sql("insert into announced_alert (id, cluster, seen_at) values (?, '', ?) on conflict do nothing").params("budget/" + s.id() + "/" + YearMonth.now(), Timestamp.from(Instant.now())).update() == 1) {
                    Map<String, String> facts = new LinkedHashMap<>();
                    facts.put("Forecast", String.format("%,.0f a month", forecast));
                    facts.put("Budget", String.format("%,d", s.budget()));
                    notifier.send(Notifier.SAVINGS, new Message(s.name() + " is over its budget", "Nodes and disks at today's size cost more than the budget.", facts, "/optimize/cost"));
                }
            } catch (RuntimeException e) { // half a sum says nothing, so it waits until every cluster answers
                LoggerFactory.getLogger(BudgetWatch.class).debug("No forecast for {}: {}", s.id(), e.getMessage());
            }
        }
    }
}
