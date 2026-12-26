package com.kro.console.optimize;

import java.sql.Date;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Measured usage per hour and cost per day. The console measures itself, so this also works without Prometheus. */
@Repository
public class UsageStore {
    static final Duration WINDOW = Duration.ofDays(7);
    private final JdbcClient db;
    private final JdbcTemplate batch;

    public UsageStore(JdbcClient db, JdbcTemplate batch) {
        this.db = db;
        this.batch = batch;
    }

    /** kind is the kind of the workload, such as Deployment. cpu and memory are the highest of its pods. */
    record Measured(String ns, String kind, String name, String container, Instant hour, double cpu, double memory) {}

    void save(String cluster, Collection<Measured> all) {
        List<Object[]> add = new ArrayList<>();
        List<Object[]> raise = new ArrayList<>();
        for (Measured m : all) {
            Timestamp hour = Timestamp.from(m.hour);
            add.add(new Object[] {cluster, m.ns, m.kind, m.name, m.container, hour, m.cpu, m.memory});
            raise.add(new Object[] {m.cpu, m.memory, cluster, m.ns, m.kind, m.name, m.container, hour, m.cpu, m.memory});
        }
        batch.batchUpdate("insert into workload_usage (cluster, namespace, kind, name, container, hour_at, cpu_max, mem_max) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing", add);
        batch.batchUpdate("update workload_usage set cpu_max = greatest(cpu_max, ?), mem_max = greatest(mem_max, ?) where cluster = ? and namespace = ? and kind = ? and name = ? and container = ? and hour_at = ? and (cpu_max < ? or mem_max < ?)", raise);
    }

    boolean empty(String cluster) {
        return db.sql("select count(*) from (select 1 from workload_usage where cluster = ? limit 1) t").param(cluster).query(Integer.class).single() == 0;
    }

    /** cpu is the 95th percentile of the hourly peaks, cpuTop the highest one, memory the highest one. */
    record Peak(double cpu, double cpuTop, double memory, int hours) {}

    static String key(String ns, String kind, String name, String container) {
        return ns + "/" + kind + "/" + name + "/" + container;
    }

    Map<String, Peak> peaks(String cluster) {
        Map<String, Peak> out = new HashMap<>();
        db.sql("select namespace, kind, name, container, percentile_cont(0.95) within group (order by cpu_max), max(cpu_max), max(mem_max), count(*) from workload_usage where cluster = ? and hour_at > ? group by namespace, kind, name, container")
                .params(cluster, Timestamp.from(Instant.now().minus(WINDOW))).query(r -> {
                    out.put(key(r.getString(1), r.getString(2), r.getString(3), r.getString(4)), new Peak(r.getDouble(5), r.getDouble(6), r.getDouble(7), r.getInt(8)));
                });
        return out;
    }

    /** Costs of one day: all nodes, what the pods reserve, and what they use. */
    public record Day(String cluster, LocalDate day, double nodes, double reserved, double used) {}

    void save(Day d) {
        db.sql("insert into cost_day (cluster, day_on, nodes, reserved, used) values (?, ?, ?, ?, ?) on conflict do nothing").params(d.cluster, Date.valueOf(d.day), d.nodes, d.reserved, d.used).update();
        db.sql("update cost_day set nodes = ?, reserved = ?, used = ? where cluster = ? and day_on = ?").params(d.nodes, d.reserved, d.used, d.cluster, Date.valueOf(d.day)).update();
    }

    public List<Day> days(int count) {
        return db.sql("select cluster, day_on, nodes, reserved, used from cost_day where day_on > ? order by day_on").param(Date.valueOf(LocalDate.now().minusDays(count)))
                .query((r, i) -> new Day(r.getString(1), r.getDate(2).toLocalDate(), r.getDouble(3), r.getDouble(4), r.getDouble(5))).list();
    }

    /** Turns every amount already recorded into another currency. */
    public void convert(double rate, boolean budgets) {
        db.sql("update cost_day set nodes = nodes * ?, reserved = reserved * ?, used = used * ?").params(rate, rate, rate).update();
        db.sql("update optimization_run set saving = saving * ?").param(rate).update();
        if (budgets) {
            for (String column : List.of("budget", "spend")) {
                db.sql("update subscription set " + column + " = cast(least(round(" + column + " * cast(? as double precision)), 2000000000) as integer) where " + column + " is not null").param(rate).update();
            }
        }
    }

    void forgetOld(int costDays) {
        db.sql("delete from workload_usage where hour_at < ?").param(Timestamp.from(Instant.now().minus(WINDOW).minus(Duration.ofDays(1)))).update();
        db.sql("delete from cost_day where day_on < ?").param(Date.valueOf(LocalDate.now().minusDays(costDays))).update();
    }
}
