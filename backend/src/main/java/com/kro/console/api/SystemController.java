package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.jobs.Jobs;
import com.kro.console.kubernetes.Queries;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** The part of the Settings page about how the console itself works: schedules, limits, queries, sessions and Microsoft sign-in. */
@RestController
@RequestMapping("/api/settings")
class SystemController {
    private final SettingsStore settings;
    private final Guard guard;
    private final AuditLog audit;
    private final Notifier notifier;
    private final Jobs jobs;
    private final ClusterRegistry registry;

    SystemController(SettingsStore settings, Guard guard, AuditLog audit, Notifier notifier, Jobs jobs, ClusterRegistry registry) {
        this.settings = settings;
        this.guard = guard;
        this.audit = audit;
        this.notifier = notifier;
        this.jobs = jobs;
        this.registry = registry;
    }

    record EntraView(boolean enabled, String tenantId, String clientId, boolean hasSecret, boolean fromEnvironment) {}

    record View(String zone, List<Jobs.View> jobs, SettingsStore.Sessions sessions, SettingsStore.Limits limits, SettingsStore.Connection connection, Map<String, String> queries, Map<String, String> usualQueries,
                Map<String, Map<String, String>> gateways, List<String> prometheus, EntraView entra) {}

    @GetMapping("/system")
    View view(Actor a) {
        guard.platform(a, "settings", Target.PLATFORM, "open the settings");
        SettingsStore.Entra e = settings.entra();
        return new View(settings.schedules().zone(), jobs.view(), settings.sessions(), settings.limits(), settings.connection(), settings.queries(), settings.usualQueries(), Queries.GATEWAYS,
                registry.clusters().stream().filter(c -> c.prometheusUrl() != null).map(ClusterStore.Cluster::id).toList(),
                new EntraView(e.enabled(), e.tenantId(), e.clientId(), settings.entraSecret() != null, settings.entraFromEnvironment()));
    }

    @PostMapping("/jobs")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void jobs(Actor a, @RequestBody SettingsStore.Schedules body) {
        guard.platform(a, "settings", Target.PLATFORM, "change schedules");
        SettingsStore.Schedules now = jobs.check(body);
        SettingsStore.Schedules old = settings.schedules();
        settings.save(SettingsStore.JOBS, now, a.person().name());
        changed(a, "schedule", old, now, false);
    }

    @PostMapping("/jobs/{id}/run")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void run(Actor a, @PathVariable String id) {
        guard.platform(a, "settings", Target.PLATFORM, "run a job");
        jobs.runNow(id);
        audit.append(AuditEvent.by(a).access("Ran a background job").note(id).build());
    }

    @PostMapping("/connection")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void connection(Actor a, @Valid @RequestBody SettingsStore.Connection body) {
        guard.platform(a, "settings", Target.PLATFORM, "change live updates");
        SettingsStore.Connection old = settings.connection();
        settings.save(SettingsStore.CONNECTION, body, a.person().name());
        changed(a, "live update", old, body, false);
    }

    @PostMapping("/limits")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void limits(Actor a, @Valid @RequestBody SettingsStore.Limits body) {
        guard.platform(a, "settings", Target.PLATFORM, "change limits");
        if (body.automateHours() < body.suggestHours()) {
            throw ApiException.badRequest("Automatic changes need at least as many hours of measurements as recommendations.");
        }
        SettingsStore.Limits old = settings.limits();
        settings.save(SettingsStore.LIMITS, body, a.person().name());
        changed(a, "limit", old, body, false);
    }

    /** Who stays signed in and for how long is about access, so it also needs the right to manage that. */
    @PostMapping("/sessions")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void sessions(Actor a, @Valid @RequestBody SettingsStore.Sessions body) {
        aboutAccess(a, "change session settings");
        if (body.idleMinutes() > body.hours() * 60) {
            throw ApiException.badRequest("The time without activity cannot be longer than the whole session.");
        }
        SettingsStore.Sessions old = settings.sessions();
        settings.save(SettingsStore.SESSIONS, body, a.person().name());
        changed(a, "session", old, body, false);
    }

    private void aboutAccess(Actor a, String attempt) {
        guard.platform(a, "settings", Target.PLATFORM, attempt);
        guard.platform(a, "iam", Target.PLATFORM, attempt);
    }

    /** An empty query goes back to the usual one. */
    @PostMapping("/queries")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void queries(Actor a, @RequestBody Map<String, String> body) {
        guard.platform(a, "settings", Target.PLATFORM, "change metric queries");
        Map<String, String> own = new LinkedHashMap<>();
        settings.usualQueries().forEach((id, usual) -> {
            String typed = body.get(id) == null ? "" : body.get(id).trim();
            if (typed.length() > 4000) {
                throw ApiException.badRequest("A query may have 4000 characters.");
            }
            if (!typed.isEmpty() && !typed.equals(usual)) {
                own.put(id, typed);
            }
        });
        Map<String, String> old = settings.queries();
        settings.save(SettingsStore.QUERIES, own, a.person().name());
        changed(a, "metric query", old, settings.queries(), false);
    }

    record Try(@NotBlank String cluster, @NotBlank @Size(max = 4000) String query) {}

    @PostMapping("/queries/try")
    ClusterGateway.Answer tryQuery(Actor a, @Valid @RequestBody Try body) {
        guard.platform(a, "settings", Target.PLATFORM, "try a metric query");
        return registry.gateway(registry.cluster(body.cluster).id()).ask(body.query);
    }

    record EntraBody(boolean enabled, @Size(max = 100) String tenantId, @Size(max = 200) String clientId, @Size(max = 500) String clientSecret) {
        @Override
        public String toString() { // request bodies end up in debug logs
            return "EntraBody";
        }
    }

    @PostMapping("/entra")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void entra(Actor a, @Valid @RequestBody EntraBody body) {
        aboutAccess(a, "change Microsoft sign-in");
        SettingsStore.Entra old = settings.entra();
        String tenant = body.tenantId == null ? "" : body.tenantId.trim();
        String client = body.clientId == null ? "" : body.clientId.trim();
        boolean fresh = body.clientSecret != null && !body.clientSecret.isBlank();
        String secret = fresh ? settings.seal(SettingsStore.ENTRA, body.clientSecret.trim()) : settings.entraFromEnvironment() ? settings.seal(SettingsStore.ENTRA, settings.entraSecret()) : old.secret();
        if (!tenant.isEmpty() && !tenant.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")) { // common and organizations would let in every tenant
            throw ApiException.badRequest("Enter the ID of your own tenant, such as 72f988bf-86f1-41af-91ab-2d7cd011db47.");
        }
        if (body.enabled && (tenant.isEmpty() || client.isEmpty() || secret == null)) {
            throw ApiException.badRequest("Enter the tenant ID, the client ID and the client secret of your app registration.");
        }
        SettingsStore.Entra now = new SettingsStore.Entra(body.enabled, tenant, client, secret);
        settings.save(SettingsStore.ENTRA, now, a.person().name());
        changed(a, "Microsoft sign-in", Map.of("enabled", old.enabled(), "tenant", old.tenantId(), "client id", old.clientId()), Map.of("enabled", now.enabled(), "tenant", tenant, "client id", client), fresh);
    }

    private void changed(Actor a, String what, Object before, Object after, boolean newSecret) {
        audit.append(AuditEvent.by(a).access("Changed " + what + " settings").note(newSecret ? "The stored secret was replaced." : "").diff(yaml(before), yaml(after)).build());
        notifier.send(Notifier.CHANGES, new Message("Changed " + what + " settings", "", Map.of("By", a.real().name()), "/settings"));
    }

    private static String yaml(Object o) {
        return Json.yaml(Json.readMap(Json.write(o)));
    }
}
