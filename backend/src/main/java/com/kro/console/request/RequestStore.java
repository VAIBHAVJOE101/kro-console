package com.kro.console.request;

import com.kro.console.access.Scope;
import com.kro.console.support.Json;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class RequestStore {
    private static final String SELECT = "select r.id, r.person, p.name, r.role_id, r.scope, r.hours, r.wanted, r.reason, r.state, r.created_at, r.decided_by, r.decided_at, r.answer from access_request r join app_user p on p.id = r.person ";
    private final JdbcClient db;

    public RequestStore(JdbcClient db) {
        this.db = db;
    }

    private static AccessRequest read(java.sql.ResultSet r, int row) throws java.sql.SQLException {
        Timestamp decided = r.getTimestamp(12);
        return new AccessRequest(r.getString(1), r.getString(2), r.getString(3), r.getString(4), Json.read(r.getString(5), Scope.class), (Integer) r.getObject(6), r.getString(7), r.getString(8), r.getString(9),
                r.getTimestamp(10).toInstant(), r.getString(11), decided == null ? null : decided.toInstant(), r.getString(13));
    }

    /** Everything still waiting, and the latest decisions. */
    public List<AccessRequest> list() {
        List<AccessRequest> out = new java.util.ArrayList<>(db.sql(SELECT + "where r.state = 'waiting' order by r.created_at").query(RequestStore::read).list());
        out.addAll(db.sql(SELECT + "where r.state <> 'waiting' order by r.decided_at desc limit 200").query(RequestStore::read).list());
        return out;
    }

    public Optional<AccessRequest> find(String id) {
        return db.sql(SELECT + "where r.id = ?").param(id).query(RequestStore::read).optional();
    }

    public void add(AccessRequest r) {
        db.sql("insert into access_request (id, person, role_id, scope, hours, wanted, reason, state, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .param(r.id()).param(r.person()).param(r.role()).param(Json.write(r.scope())).param(r.hours()).param(r.wanted()).param(r.reason()).param(r.state()).param(Timestamp.from(r.at())).update();
    }

    /** False when someone else decided first. */
    public boolean decide(String id, String state, String by, String answer) {
        return db.sql("update access_request set state = ?, decided_by = ?, decided_at = ?, answer = ? where id = ? and state = 'waiting'")
                .param(state).param(by).param(Timestamp.from(Instant.now())).param(answer).param(id).update() == 1;
    }

    /** Puts a request back when the grant could not be made after all. */
    public void reopen(String id) {
        db.sql("update access_request set state = 'waiting', decided_by = null, decided_at = null, answer = null where id = ?").param(id).update();
    }
}
