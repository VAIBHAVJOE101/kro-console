package com.kro.console.audit;

import com.kro.console.support.Json;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Append-only record of who did what. Each entry holds a SHA-256 of itself and the entry before it, so edits show. */
@Component
public class AuditLog {
    private static final String FIRST = "0".repeat(64);
    private static final Logger COPY = LoggerFactory.getLogger("kro.audit");
    private static final Duration SAME_READ = Duration.ofMinutes(10);
    private final JdbcClient db;
    private final Map<String, Instant> recentReads = new ConcurrentHashMap<>();
    private final TransactionTemplate transaction;

    public AuditLog(JdbcClient db, PlatformTransactionManager transactions) {
        this.db = db;
        transaction = new TransactionTemplate(transactions);
    }

    public record Entry(long id, AuditEvent event, String previousHash, String hash) {}

    public record Filter(Instant from, String user, String cluster, String type, String result, String text, String object, String namespace, List<String> clusters, String onlyUser) {}

    /** The database lock lets one entry in at a time across all backends, so the chain never forks. */
    public Entry append(AuditEvent e) {
        String body = Json.write(e);
        Entry entry = transaction.execute(t -> insert(e, body));
        COPY.info(body);
        return entry;
    }

    private Entry insert(AuditEvent e, String body) {
        db.sql("select id from audit_lock where id = 1 for update").query(Integer.class).single();
        Entry last = db.sql("select seq, body, previous_hash, hash from audit_event order by seq desc limit 1").query(AuditLog::entry).optional().orElse(new Entry(0, null, "", FIRST));
        long id = last.id + 1;
        Entry entry = new Entry(id, e, last.hash, digest(id, last.hash, body));
        db.sql("insert into audit_event (seq, at, user_id, type, result, cluster, namespace, name, body, previous_hash, hash) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .param(id).param(Timestamp.from(e.at())).param(e.userId()).param(e.type()).param(e.result()).param(e.cluster()).param(e.namespace()).param(e.name()).param(body).param(entry.previousHash).param(entry.hash).update();
        return entry;
    }

    /** The console refreshes itself, so the same person reading the same thing is recorded once per ten minutes. */
    public void appendRead(AuditEvent e) {
        Instant now = Instant.now();
        String key = String.join("|", e.userId(), String.valueOf(e.actor()), e.action(), String.valueOf(e.cluster()), String.valueOf(e.namespace()), String.valueOf(e.kind()), String.valueOf(e.name()), e.result(), e.client());
        Instant before = recentReads.put(key, now);
        if (before != null && before.plus(SAME_READ).isAfter(now)) {
            recentReads.put(key, before);
            return;
        }
        if (recentReads.size() > 20_000) {
            recentReads.values().removeIf(t -> t.plus(SAME_READ).isBefore(now));
        }
        append(e);
    }

    private static Entry entry(java.sql.ResultSet r, int row) throws java.sql.SQLException {
        return new Entry(r.getLong(1), Json.read(r.getString(2), AuditEvent.class), r.getString(3), r.getString(4));
    }

    private static String digest(long id, String previous, String body) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest((previous + "\n" + id + "\n" + body).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Newest first, starting below the given id. */
    public List<Entry> find(Filter f, long before, int limit) {
        List<Object> args = new ArrayList<>();
        String where = where(f, args);
        args.add(before);
        args.add(limit);
        return db.sql("select seq, body, previous_hash, hash from audit_event where " + where + " and seq < ? order by seq desc limit ?").params(args).query(AuditLog::entry).list();
    }

    public record Point(Instant at, String type, String result, String user) {}

    /** The few fields the page needs for its totals and timeline. */
    public List<Point> points(Filter f) {
        List<Object> args = new ArrayList<>();
        return db.sql("select at, type, result, user_id from audit_event where " + where(f, args) + " order by seq").params(args)
                .query((r, i) -> new Point(r.getTimestamp(1).toInstant(), r.getString(2), r.getString(3), r.getString(4))).list();
    }

    private static String where(Filter f, List<Object> args) {
        StringBuilder w = new StringBuilder("at >= ?");
        args.add(Timestamp.from(f.from));
        equal(w, args, "user_id", f.user);
        equal(w, args, "cluster", f.cluster);
        equal(w, args, "type", f.type);
        equal(w, args, "result", f.result);
        equal(w, args, "name", f.object);
        equal(w, args, "namespace", f.namespace);
        if (f.text != null && !f.text.isBlank()) {
            w.append(" and lower(body) like ? escape '!'");
            args.add("%" + f.text.toLowerCase().replaceAll("([!%_])", "!$1") + "%");
        }
        if (f.clusters != null) { // null means everything is visible
            w.append(" and (user_id = ?");
            args.add(f.onlyUser);
            if (!f.clusters.isEmpty()) {
                w.append(" or cluster in (").append(String.join(", ", java.util.Collections.nCopies(f.clusters.size(), "?"))).append(")");
                args.addAll(f.clusters);
            }
            w.append(")");
        }
        return w.toString();
    }

    private static void equal(StringBuilder w, List<Object> args, String column, String value) {
        if (value != null && !value.isBlank()) {
            w.append(" and ").append(column).append(" = ?");
            args.add(value);
        }
    }

    public record Check(long entries, List<Long> broken) {}

    /** Recomputes every hash. */
    public Check verify() {
        List<Long> broken = new ArrayList<>();
        String[] previous = {FIRST};
        long[] count = {0};
        each(row -> {
            if (row.id != count[0] + 1 || !row.previous.equals(previous[0]) || !row.hash.equals(digest(row.id, row.previous, row.body))) {
                broken.add(row.id);
            }
            previous[0] = row.hash;
            count[0] = row.id;
        });
        return new Check(count[0], broken);
    }

    private record Row(long id, String body, String previous, String hash) {}

    private void each(Consumer<Row> use) {
        for (long from = 0; ; ) {
            List<Row> page = db.sql("select seq, body, previous_hash, hash from audit_event where seq > ? order by seq limit 1000").param(from).query((r, i) -> new Row(r.getLong(1), r.getString(2), r.getString(3), r.getString(4))).list();
            if (page.isEmpty()) {
                return;
            }
            page.forEach(use);
            from = page.getLast().id;
        }
    }
}
