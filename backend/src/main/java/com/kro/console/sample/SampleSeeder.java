package com.kro.console.sample;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Grant;
import com.kro.console.access.Person;
import com.kro.console.access.Scope;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.K8s;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/** Puts the invented company into an empty database. */
@Component
@ConditionalOnProperty("kro.sample.enabled")
public class SampleSeeder {
    private final SampleEstate estate;
    private final ClusterStore clusters;
    private final AccessStore access;
    private final AuditLog audit;

    public SampleSeeder(SampleEstate estate, ClusterStore clusters, AccessStore access, AuditLog audit) {
        this.estate = estate;
        this.clusters = clusters;
        this.access = access;
        this.audit = audit;
    }

    public void seed(String passwordHash) {
        List<Person> people = estate.section("users").stream().map(SampleSeeder::person).toList();
        if (access.person(people.getFirst().id()).isEmpty()) {
            estate.section("tenants").forEach(t -> clusters.add(new ClusterStore.Tenant(K8s.text(t, "id"), K8s.text(t, "name"), K8s.text(t, "domain"))));
            estate.section("subscriptions").forEach(s -> clusters.add(subscription(s)));
            estate.section("clusters").forEach(c -> clusters.add(cluster(c)));
            people.forEach(access::save);
            estate.section("grants").forEach(g -> access.add(new Grant("sample-" + K8s.text(g, "id"), K8s.text(g, "who"), K8s.text(g, "role"), scope(K8s.map(g, "scope")), K8s.text(g, "by"), time(g, "at"), time(g, "expires"))));
            Map<String, Person> byId = people.stream().collect(Collectors.toMap(Person::id, p -> p));
            estate.section("audit").forEach(e -> {
                Person p = byId.get(K8s.text(e, "uid"));
                AuditEvent.Builder b = AuditEvent.by(new Actor(p, p, K8s.text(e, "ip"), K8s.text(e, "client"))).did(K8s.text(e, "cls"), K8s.text(e, "act")).at(time(e, "at"))
                        .on(K8s.text(e, "c"), K8s.text(e, "ns"), K8s.text(e, "kind"), K8s.text(e, "name")).request(K8s.text(e, "req")).note(K8s.text(e, "note")).diff((String) e.get("before"), (String) e.get("after"));
                audit.append((AuditEvent.DENIED.equals(e.get("result")) ? b.denied() : b).build());
            });
        }
        people.stream().filter(p -> !p.service()).forEach(p -> access.setPassword(p.id(), passwordHash));
    }

    private static Person person(Map<String, Object> u) {
        List<String> groups = ((List<?>) u.getOrDefault("groups", List.of())).stream().map(String::valueOf).toList();
        return new Person(K8s.text(u, "id"), K8s.text(u, "name"), K8s.text(u, "mail"), K8s.text(u, "via"), K8s.text(u, "title"), groups, K8s.flag(u, "bot") || u.get("bot") != null, true, time(u, "lastSeen"));
    }

    public static ClusterStore.Subscription subscription(Map<String, Object> s) {
        return new ClusterStore.Subscription(K8s.text(s, "id"), K8s.text(s, "tenant"), K8s.text(s, "name"), K8s.text(s, "ref"), K8s.text(s, "owner"), K8s.number(s, 0, "budget"), K8s.number(s, 0, "spend"), time(s, "addedAt"));
    }

    public static ClusterStore.Cluster cluster(Map<String, Object> c) {
        Instant added = time(c, "addedAt");
        return new ClusterStore.Cluster(K8s.text(c, "id"), K8s.text(c, "sub"), K8s.text(c, "env"), K8s.text(c, "region"), ClusterStore.SAMPLE, null, null, added == null ? Instant.now() : added);
    }

    private static Scope scope(Map<String, Object> s) {
        return new Scope(K8s.text(s, "sub"), K8s.text(s, "cluster"), K8s.text(s, "ns"), K8s.text(s, "kind"), K8s.text(s, "name"));
    }

    private static Instant time(Map<String, Object> o, String key) {
        String text = K8s.text(o, key);
        return text.isEmpty() ? null : Instant.parse(text);
    }
}
