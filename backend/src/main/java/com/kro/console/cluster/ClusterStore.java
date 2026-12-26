package com.kro.console.cluster;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Tenants, subscriptions and the clusters connected to them. */
@Repository
public class ClusterStore {
    public static final String SAMPLE = "sample";
    public static final String KUBERNETES = "kubernetes";
    private final JdbcClient db;

    public ClusterStore(JdbcClient db) {
        this.db = db;
    }

    public record Tenant(String id, String name, String domain) {}

    public record Subscription(String id, String tenant, String name, String reference, String owner, Integer budget, Integer spend, Instant addedAt) {}

    public record Cluster(String id, String subscription, String environment, String region, String source, String context, String prometheusUrl, Instant addedAt,
                          String apiServer, String account, Instant tokenExpiresAt, Instant credentialsAt) {
        /** A sample cluster, or one reached through a kubeconfig context. */
        public Cluster(String id, String subscription, String environment, String region, String source, String context, String prometheusUrl, Instant addedAt) {
            this(id, subscription, environment, region, source, context, prometheusUrl, addedAt, null, null, null, null);
        }
    }

    /** The token as SecretBox encrypted it. Kept out of Cluster so it is only read when a connection opens. */
    public record Credentials(String certificate, String tokenSealed) {}

    public List<Tenant> tenants() {
        return db.sql("select id, name, domain from tenant order by name").query(Tenant.class).list();
    }

    public List<Subscription> subscriptions() {
        return db.sql("select id, tenant, name, reference, owner, budget, spend, added_at from subscription order by added_at, name").query((r, i) -> new Subscription(r.getString(1), r.getString(2),
                r.getString(3), r.getString(4), r.getString(5), (Integer) r.getObject(6), (Integer) r.getObject(7), r.getTimestamp(8).toInstant())).list();
    }

    public List<Cluster> clusters() {
        return db.sql("select id, subscription, environment, region, source, context, prometheus_url, added_at, api_server, account, token_expires_at, credentials_at from cluster order by added_at, id")
                .query((r, i) -> new Cluster(r.getString(1), r.getString(2), r.getString(3), r.getString(4), r.getString(5), r.getString(6), r.getString(7), r.getTimestamp(8).toInstant(),
                        r.getString(9), r.getString(10), instant(r.getTimestamp(11)), instant(r.getTimestamp(12)))).list();
    }

    private static Instant instant(Timestamp t) {
        return t == null ? null : t.toInstant();
    }

    private static Timestamp timestamp(Instant i) {
        return i == null ? null : Timestamp.from(i);
    }

    public Credentials credentials(String id) {
        return db.sql("select ca_certificate, token_sealed from cluster where id = ?").param(id).query((r, i) -> new Credentials(r.getString(1), r.getString(2))).single();
    }

    /** credentials_at changes with it, which makes every backend open a new connection. */
    public void saveCredentials(String id, Credentials c, String account, Instant expiresAt) {
        db.sql("update cluster set ca_certificate = ?, token_sealed = ?, account = ?, token_expires_at = ?, credentials_at = ? where id = ?")
                .param(c.certificate).param(c.tokenSealed).param(account).param(timestamp(expiresAt)).param(Timestamp.from(Instant.now())).param(id).update();
    }

    /** The same token under a newer key. */
    public void reseal(String id, String tokenSealed) {
        db.sql("update cluster set token_sealed = ? where id = ?").params(tokenSealed, id).update();
    }

    public Optional<Cluster> cluster(String id) {
        return clusters().stream().filter(c -> c.id().equals(id)).findFirst();
    }

    public void add(Tenant t) {
        db.sql("insert into tenant (id, name, domain) values (?, ?, ?)").params(t.id(), t.name(), t.domain()).update();
    }

    public void add(Subscription s) {
        db.sql("insert into subscription (id, tenant, name, reference, owner, budget, spend, added_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
                .param(s.id()).param(s.tenant()).param(s.name()).param(s.reference()).param(s.owner()).param(s.budget()).param(s.spend()).param(Timestamp.from(s.addedAt())).update();
    }

    public void change(Subscription s) {
        db.sql("update subscription set tenant = ?, name = ?, reference = ?, owner = ?, budget = ? where id = ?")
                .param(s.tenant()).param(s.name()).param(s.reference()).param(s.owner()).param(s.budget()).param(s.id()).update();
    }

    public void removeSubscription(String id) {
        db.sql("delete from subscription where id = ?").param(id).update();
    }

    public void removeEmptyTenants() {
        db.sql("delete from tenant where not exists (select 1 from subscription where subscription.tenant = tenant.id)").update();
    }

    public void add(Cluster c) {
        db.sql("insert into cluster (id, subscription, environment, region, source, context, prometheus_url, added_at, api_server) values (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .param(c.id()).param(c.subscription()).param(c.environment()).param(c.region()).param(c.source()).param(c.context()).param(c.prometheusUrl()).param(Timestamp.from(c.addedAt())).param(c.apiServer()).update();
    }

    public void removeCluster(String id) {
        db.sql("delete from cluster where id = ?").param(id).update();
    }
}
