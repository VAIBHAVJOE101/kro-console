package com.kro.console.optimize;

import com.kro.console.support.Json;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Policies, and the changes made because of them. */
@Repository
public class PolicyStore {
    private static final String POLICY = "select id, cluster, namespace, kind, name, body, owner, owner_name, changed_at from optimization_policy ";
    private static final String RUN = "select id, cluster, namespace, kind_key, kind, name, type, before_state, after_state, saving, state, automatic, by_name, note, created_at, check_until from optimization_run ";
    private final JdbcClient db;

    public PolicyStore(JdbcClient db) {
        this.db = db;
    }

    private static Policy policy(ResultSet r, int row) throws SQLException {
        return new Policy(r.getString(1), r.getString(2), r.getString(3), r.getString(4), r.getString(5), Json.read(r.getString(6), Policy.Rules.class), r.getString(7), r.getString(8), r.getTimestamp(9).toInstant());
    }

    public List<Policy> policies() {
        return db.sql(POLICY + "order by cluster, namespace, kind, name").query(PolicyStore::policy).list();
    }

    public Optional<Policy> policy(String id) {
        return db.sql(POLICY + "where id = ?").param(id).query(PolicyStore::policy).optional();
    }

    public void add(Policy p) {
        db.sql("insert into optimization_policy (id, cluster, namespace, kind, name, body, owner, owner_name, changed_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .params(p.id(), p.cluster(), p.ns(), p.kind(), p.name(), Json.write(p.rules()), p.owner(), p.ownerName(), Timestamp.from(p.changedAt())).update();
    }

    public void change(Policy p) {
        db.sql("update optimization_policy set body = ?, owner = ?, owner_name = ?, changed_at = ? where id = ?").params(Json.write(p.rules()), p.owner(), p.ownerName(), Timestamp.from(p.changedAt()), p.id()).update();
    }

    public void remove(String id) {
        db.sql("delete from optimization_policy where id = ?").param(id).update();
    }

    private static Run run(ResultSet r, int row) throws SQLException {
        Timestamp until = r.getTimestamp(16);
        return new Run(r.getString(1), r.getString(2), r.getString(3), r.getString(4), r.getString(5), r.getString(6), r.getString(7), Json.readMap(r.getString(8)), Json.readMap(r.getString(9)), r.getDouble(10),
                r.getString(11), r.getBoolean(12), r.getString(13), r.getString(14), r.getTimestamp(15).toInstant(), until == null ? null : until.toInstant());
    }

    /** Newest first. */
    public List<Run> runs(Duration age, int limit) {
        return db.sql(RUN + "where created_at > ? order by created_at desc limit ?").params(Timestamp.from(Instant.now().minus(age)), limit).query(PolicyStore::run).list();
    }

    List<Run> runsOf(String cluster, Duration age) {
        return db.sql(RUN + "where cluster = ? and created_at > ? order by created_at desc").params(cluster, Timestamp.from(Instant.now().minus(age))).query(PolicyStore::run).list();
    }

    /** Changes that still need attention: being watched, or asleep. */
    List<Run> open() {
        return db.sql(RUN + "where state in ('checking', 'asleep') order by created_at").query(PolicyStore::run).list();
    }

    public Optional<Run> run(String id) {
        return db.sql(RUN + "where id = ?").param(id).query(PolicyStore::run).optional();
    }

    void add(Run r) {
        db.sql("insert into optimization_run (id, cluster, namespace, kind_key, kind, name, type, before_state, after_state, saving, state, automatic, by_name, note, created_at, check_until) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .param(r.id()).param(r.cluster()).param(r.ns()).param(r.key()).param(r.kind()).param(r.name()).param(r.type()).param(Json.write(r.before())).param(Json.write(r.after())).param(r.saving()).param(r.state())
                .param(r.automatic()).param(r.by()).param(r.note()).param(Timestamp.from(r.at())).param(r.checkUntil() == null ? null : Timestamp.from(r.checkUntil())).update();
    }

    /** False when it already moved on. */
    boolean move(Run r, String state, String note) {
        String text = note != null && note.length() > 490 ? note.substring(0, 490) + "…" : note;
        return db.sql("update optimization_run set state = ?, note = ? where id = ? and state = ?").param(state).param(text).param(r.id()).param(r.state()).update() == 1;
    }

    void forgetOld(int days) {
        db.sql("delete from optimization_run where created_at < ? and state not in ('checking', 'asleep')").param(Timestamp.from(Instant.now().minus(Duration.ofDays(days)))).update();
    }

    /** True for the one backend that may do the job until the time is over. */
    boolean lease(String job, Duration time) {
        Instant now = Instant.now();
        db.sql("insert into job_lease (id, until_at) values (?, ?) on conflict do nothing").params(job, Timestamp.from(Instant.EPOCH)).update();
        return db.sql("update job_lease set until_at = ? where id = ? and until_at <= ?").params(Timestamp.from(now.plus(time)), job, Timestamp.from(now)).update() == 1;
    }

    void release(String job) {
        db.sql("update job_lease set until_at = ? where id = ?").params(Timestamp.from(Instant.EPOCH), job).update();
    }

    /** Replicas are a plain number, sizes are maps. */
    static Map<String, Object> replicas(int n) {
        return Map.of("replicas", n);
    }
}
