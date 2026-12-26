package com.kro.console.api;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.access.Person;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.support.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The audit log. People see their own entries, plus those of clusters where they may read the log. */
@RestController
@RequestMapping("/api/audit")
class AuditController {
    private static final int BARS = 24;
    private static final int EXPORT_LIMIT = 50_000;
    private final AuditLog audit;
    private final AccessPolicy policy;
    private final AccessStore store;
    private final ClusterRegistry registry;
    private final Guard guard;

    AuditController(AuditLog audit, AccessPolicy policy, AccessStore store, ClusterRegistry registry, Guard guard) {
        this.audit = audit;
        this.policy = policy;
        this.store = store;
        this.registry = registry;
        this.guard = guard;
    }

    /** Query parameters shared by every view of the log. range is in seconds. */
    record Query(Integer range, String user, String cluster, String type, String result, String q, String object, String namespace) {
        long seconds() {
            return range == null ? 86_400 : Math.clamp(range, 60, 400 * 86_400);
        }
    }

    private AuditLog.Filter filter(Actor a, Query q) {
        Person p = a.person();
        List<String> clusters = readsEverything(p) ? null : registry.clusters().stream().filter(c -> policy.can(p, "audit", "", new Target(c.subscription(), c.id(), "", "", "", ""))).map(ClusterStore.Cluster::id).toList();
        return new AuditLog.Filter(Instant.now().minusSeconds(q.seconds()), q.user, q.cluster, q.type, q.result, q.q, q.object, q.namespace, clusters, p.id());
    }

    private boolean readsEverything(Person p) {
        return policy.can(p, "audit", "", Target.PLATFORM);
    }

    record Entry(long id, AuditEvent event) {}

    /** Newest first. Pass the last id as before to get the next page. */
    @GetMapping
    List<Entry> list(Actor a, Query query, @RequestParam(defaultValue = "9223372036854775807") long before, @RequestParam(defaultValue = "60") int limit) {
        return audit.find(filter(a, query), before, Math.clamp(limit, 1, 200)).stream().map(e -> new Entry(e.id(), brief(e.event()))).toList();
    }

    /** Manifests can be large, so lists leave them out. */
    private static AuditEvent brief(AuditEvent e) {
        return new AuditEvent(e.at(), e.who(), e.userId(), e.mail(), e.via(), e.ip(), e.client(), e.actor(), e.action(), e.type(), e.result(), e.cluster(), e.namespace(), e.kind(), e.name(), e.request(), e.note(), null, null);
    }

    @GetMapping("/{id}")
    AuditLog.Entry one(Actor a, @PathVariable long id) {
        AuditLog.Filter all = filter(a, new Query(400 * 86_400, null, null, null, null, null, null, null));
        return audit.find(all, id + 1, 1).stream().filter(e -> e.id() == id).findFirst().orElseThrow(() -> ApiException.notFound("There is no such entry, or you may not see it."));
    }

    record Bar(Instant from, int succeeded, int denied) {}

    record Someone(String id, String name) {}

    record Summary(boolean everyone, int total, int changes, int denied, int people, Map<String, Long> types, List<Bar> bars, List<Someone> names) {}

    @GetMapping("/summary")
    Summary summary(Actor a, Query query) {
        AuditLog.Filter f = filter(a, query);
        List<AuditLog.Point> points = audit.points(f);
        long step = Duration.ofSeconds(query.seconds()).toMillis() / BARS;
        int[][] counts = new int[BARS][2];
        points.forEach(p -> counts[(int) Math.clamp(Duration.between(f.from(), p.at()).toMillis() / step, 0, BARS - 1)][p.result().equals(AuditEvent.DENIED) ? 1 : 0]++);
        List<Bar> bars = java.util.stream.IntStream.range(0, BARS).mapToObj(i -> new Bar(f.from().plusMillis(i * step), counts[i][0], counts[i][1])).toList();
        Map<String, Long> types = points.stream().collect(Collectors.groupingBy(AuditLog.Point::type, LinkedHashMap::new, Collectors.counting()));
        boolean everyone = f.clusters() == null || !f.clusters().isEmpty();
        List<Someone> names = everyone ? store.people().stream().map(p -> new Someone(p.id(), p.name())).toList() : List.of();
        return new Summary(everyone, points.size(), (int) points.stream().filter(p -> p.type().equals("change") || p.type().equals("access")).count(),
                (int) points.stream().filter(p -> p.result().equals(AuditEvent.DENIED)).count(), (int) points.stream().map(AuditLog.Point::user).distinct().count(), types, bars, names);
    }

    @PostMapping("/verify")
    AuditLog.Check verify(Actor a) {
        guard.platformSomewhere(a, "audit", "verify the audit log");
        AuditLog.Check check = audit.verify();
        audit.append(AuditEvent.by(a).read("Verified audit integrity").note(check.broken().isEmpty() ? "No problems found" : check.broken().size() + " entries do not match").build());
        return check;
    }

    @GetMapping("/export")
    ResponseEntity<String> export(Actor a, Query query) {
        List<AuditLog.Entry> entries = audit.find(filter(a, query), Long.MAX_VALUE, EXPORT_LIMIT);
        audit.append(AuditEvent.by(a).read("Exported " + entries.size() + " audit events").build());
        StringBuilder csv = new StringBuilder("id,at,who,mail,actor,via,action,type,result,cluster,namespace,kind,name,request,note,ip,client,hash\r\n");
        for (AuditLog.Entry e : entries) {
            AuditEvent v = e.event();
            csv.append(Stream.of(e.id(), v.at(), v.who(), v.mail(), v.actor(), v.via(), v.action(), v.type(), v.result(), v.cluster(), v.namespace(), v.kind(), v.name(), v.request(), v.note(), v.ip(), v.client(), e.hash())
                    .map(AuditController::cell).collect(Collectors.joining(","))).append("\r\n");
        }
        return ResponseEntity.ok().header(HttpHeaders.CONTENT_TYPE, "text/csv;charset=UTF-8")
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename("kro-audit.csv").build().toString()).body(csv.toString());
    }

    /** A leading quote stops spreadsheets from running a value as a formula. */
    private static String cell(Object value) {
        String s = value == null ? "" : value.toString();
        return '"' + (s.matches("(?s)[=+\\-@\\t\\r].*") ? "'" + s : s).replace("\"", "\"\"") + '"';
    }
}
