package com.kro.console.access;

import com.kro.console.support.Json;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** People, roles and grants. Roles and grants are read on every request, so they are kept for a few seconds. */
@Repository
public class AccessStore {
    private static final long KEEP_MILLIS = 5000;
    private final JdbcClient db;
    private volatile Snapshot snapshot;

    public AccessStore(JdbcClient db) {
        this.db = db;
    }

    private record Snapshot(long until, List<Role> roles, List<Grant> grants) {}

    private record Permissions(Map<String, List<String>> groups, List<String> platform) {}

    private Snapshot current() {
        Snapshot s = snapshot;
        if (s == null || System.currentTimeMillis() > s.until) {
            List<Role> roles = db.sql("select id, name, description, built_in, permissions from app_role order by built_in desc, name").query((r, i) -> {
                Permissions p = Json.read(r.getString(5), Permissions.class);
                return new Role(r.getString(1), r.getString(2), r.getString(3), r.getBoolean(4), p.groups, p.platform);
            }).list();
            List<Grant> grants = db.sql("select id, who, role_id, scope, granted_by, granted_at, expires_at from access_grant order by granted_at").query((r, i) -> new Grant(r.getString(1), r.getString(2),
                    r.getString(3), Json.read(r.getString(4), Scope.class), r.getString(5), r.getTimestamp(6).toInstant(), instant(r.getTimestamp(7)))).list();
            snapshot = s = new Snapshot(System.currentTimeMillis() + KEEP_MILLIS, roles, grants);
        }
        return s;
    }

    private static Instant instant(Timestamp t) {
        return t == null ? null : t.toInstant();
    }

    public List<Role> roles() {
        return current().roles;
    }

    public Optional<Role> role(String id) {
        return roles().stream().filter(r -> r.id().equals(id)).findFirst();
    }

    public List<Grant> grants() {
        return current().grants.stream().filter(Grant::active).toList();
    }

    public void save(Role r) {
        String permissions = Json.write(new Permissions(r.permissions(), r.platform()));
        db.sql("insert into app_role (id, name, description, built_in, permissions) values (?, ?, ?, ?, ?) on conflict do nothing").params(r.id(), r.name(), r.description(), r.builtIn(), permissions).update();
        db.sql("update app_role set name = ?, description = ?, built_in = ?, permissions = ? where id = ?").params(r.name(), r.description(), r.builtIn(), permissions, r.id()).update();
        snapshot = null;
    }

    public void saveBuiltInRoles() {
        Role.builtInRoles().forEach(this::save);
    }

    public void deleteRole(String id) {
        db.sql("delete from app_role where id = ?").param(id).update();
        snapshot = null;
    }

    public void add(Grant g) {
        db.sql("insert into access_grant (id, who, role_id, scope, granted_by, granted_at, expires_at) values (?, ?, ?, ?, ?, ?, ?) on conflict do nothing").param(g.id()).param(g.who()).param(g.role())
                .param(Json.write(g.scope())).param(g.by()).param(Timestamp.from(g.at())).param(g.expires() == null ? null : Timestamp.from(g.expires())).update();
        snapshot = null;
    }

    public void deleteGrant(String id) {
        db.sql("delete from access_grant where id = ?").param(id).update();
        snapshot = null;
    }

    /** Grants that name this cluster, so that connecting another one under the same name starts without them. */
    public int deleteGrantsOn(String cluster) {
        List<Grant> found = current().grants.stream().filter(g -> cluster.equals(g.scope().cluster())).toList();
        found.forEach(g -> deleteGrant(g.id()));
        return found.size();
    }

    private static final String PERSON = "select id, name, mail, via, title, team_list, service, sample, last_seen from app_user ";

    public List<Person> people() {
        return db.sql(PERSON + "order by name").query(AccessStore::person).list();
    }

    private static Person person(java.sql.ResultSet r, int row) throws java.sql.SQLException {
        return new Person(r.getString(1), r.getString(2), r.getString(3), r.getString(4),
                r.getString(5), r.getString(6) == null || r.getString(6).isBlank() ? List.of() : List.of(r.getString(6).split("\n")), r.getBoolean(7), r.getBoolean(8), instant(r.getTimestamp(9)));
    }

    public Optional<Person> person(String id) {
        return db.sql(PERSON + "where id = ?").param(id).query(AccessStore::person).optional();
    }

    public List<Person> withMail(String mail) {
        return db.sql(PERSON + "where lower(mail) = ?").param(mail.toLowerCase()).query(AccessStore::person).list();
    }

    /** Adds the person or refreshes what the identity provider said about them. */
    public void save(Person p) {
        String groups = String.join("\n", p.groups());
        Timestamp seen = p.lastSeen() == null ? null : Timestamp.from(p.lastSeen());
        db.sql("insert into app_user (id, name, mail, via, title, team_list, service, sample, last_seen) values (?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing")
                .param(p.id()).param(p.name()).param(p.mail()).param(p.via()).param(p.title()).param(groups).param(p.service()).param(p.sample()).param(seen).update();
        db.sql("update app_user set name = ?, mail = ?, via = ?, title = ?, team_list = ?, last_seen = ? where id = ?").param(p.name()).param(p.mail()).param(p.via()).param(p.title()).param(groups).param(seen).param(p.id()).update();
    }

    public void seen(String personId) {
        db.sql("update app_user set last_seen = ? where id = ?").params(Timestamp.from(Instant.now()), personId).update();
    }

    public void setPassword(String personId, String hash) {
        db.sql("update app_user set password_hash = ? where id = ?").params(hash, personId).update();
    }

    public Optional<String> passwordHash(String personId) {
        return db.sql("select password_hash from app_user where id = ? and password_hash is not null").param(personId).query(String.class).optional();
    }
}
