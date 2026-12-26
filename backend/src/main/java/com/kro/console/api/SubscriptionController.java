package com.kro.console.api;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Subscriptions group clusters. They are kept by hand here and are not read from Azure. */
@RestController
@RequestMapping("/api")
class SubscriptionController {
    private final ClusterStore clusters;
    private final AccessStore access;
    private final Guard guard;
    private final AuditLog audit;
    private final Notifier notifier;
    private final SettingsStore settings;

    SubscriptionController(ClusterStore clusters, AccessStore access, Guard guard, AuditLog audit, Notifier notifier, SettingsStore settings) {
        this.clusters = clusters;
        this.access = access;
        this.guard = guard;
        this.audit = audit;
        this.notifier = notifier;
        this.settings = settings;
    }

    @GetMapping("/tenants")
    List<ClusterStore.Tenant> tenants(Actor a) {
        guard.platformSomewhere(a, "onboard", "manage subscriptions");
        return clusters.tenants();
    }

    /** tenant is an existing id. newTenant is a name, used when tenant is empty. */
    record Body(@NotBlank @Size(max = 200) String name, String tenant, @Size(max = 200) String newTenant, @Size(max = 100) String reference, @Size(max = 200) String owner, @Min(0) @Max(1_000_000_000) Integer budget) {}

    @PostMapping("/subscriptions")
    @ResponseStatus(HttpStatus.CREATED)
    synchronized ClusterStore.Subscription add(Actor a, @Valid @RequestBody Body body) {
        guard.platform(a, "onboard", Target.PLATFORM, "add subscription " + body.name);
        unique(body.name, null);
        ClusterStore.Subscription s = new ClusterStore.Subscription("sub-" + UUID.randomUUID().toString().substring(0, 8), tenant(body), body.name.trim(), blank(body.reference), blank(body.owner), body.budget, null, Instant.now());
        clusters.add(s);
        record(a, "Added subscription", s.name(), "", yaml(s));
        return s;
    }

    @PutMapping("/subscriptions/{id}")
    synchronized ClusterStore.Subscription change(Actor a, @PathVariable String id, @Valid @RequestBody Body body) {
        ClusterStore.Subscription old = find(id);
        guard.platform(a, "onboard", Target.PLATFORM, "change subscription " + old.name());
        unique(body.name, id);
        ClusterStore.Subscription s = new ClusterStore.Subscription(id, tenant(body), body.name.trim(), blank(body.reference), blank(body.owner), body.budget, old.spend(), old.addedAt());
        clusters.change(s);
        clusters.removeEmptyTenants();
        record(a, "Changed subscription", s.name(), yaml(old), yaml(s));
        return s;
    }

    @DeleteMapping("/subscriptions/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void remove(Actor a, @PathVariable String id) {
        ClusterStore.Subscription old = find(id);
        guard.platform(a, "onboard", Target.PLATFORM, "remove subscription " + old.name());
        if (clusters.clusters().stream().anyMatch(c -> c.subscription().equals(id))) {
            throw ApiException.conflict("Disconnect the clusters in this subscription first.");
        }
        if (id.equals(settings.gitHub().subscription())) {
            throw ApiException.conflict("GitHub members get their default role on this subscription. Change that in Settings first.");
        }
        access.grants().stream().filter(g -> g.scope().sub().equals(id)).forEach(g -> access.deleteGrant(g.id()));
        clusters.removeSubscription(id);
        clusters.removeEmptyTenants();
        record(a, "Removed subscription", old.name(), yaml(old), "");
    }

    private ClusterStore.Subscription find(String id) {
        return clusters.subscriptions().stream().filter(s -> s.id().equals(id)).findFirst().orElseThrow(() -> ApiException.notFound("There is no such subscription."));
    }

    private void unique(String name, String except) {
        if (clusters.subscriptions().stream().anyMatch(s -> !s.id().equals(except) && s.name().equalsIgnoreCase(name.trim()))) {
            throw ApiException.conflict("Another subscription already has this name.");
        }
    }

    private String tenant(Body body) {
        List<ClusterStore.Tenant> all = clusters.tenants();
        if (body.tenant != null && !body.tenant.isBlank()) {
            return all.stream().map(ClusterStore.Tenant::id).filter(body.tenant::equals).findFirst().orElseThrow(() -> ApiException.badRequest("There is no such tenant."));
        }
        if (body.newTenant == null || body.newTenant.isBlank()) {
            throw ApiException.badRequest("Choose a tenant or name a new one.");
        }
        String name = body.newTenant.trim();
        return all.stream().filter(t -> t.name().equalsIgnoreCase(name)).map(ClusterStore.Tenant::id).findFirst().orElseGet(() -> {
            String id = "tenant-" + UUID.randomUUID().toString().substring(0, 8);
            clusters.add(new ClusterStore.Tenant(id, name, null));
            return id;
        });
    }

    private void record(Actor a, String action, String name, String before, String after) {
        audit.append(AuditEvent.by(a).change(action).on("", "", "Subscription", name).diff(before, after).build());
        notifier.send(Notifier.CHANGES, new Message(action + " " + name, "", Map.of("By", a.real().name()), "/clusters"));
    }

    private String yaml(ClusterStore.Subscription s) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("name", s.name());
        out.put("tenant", clusters.tenants().stream().filter(t -> t.id().equals(s.tenant())).map(ClusterStore.Tenant::name).findFirst().orElse(s.tenant()));
        out.put("reference", s.reference());
        out.put("owner", s.owner());
        out.put("budget", s.budget());
        return Json.yaml(out);
    }

    private static String blank(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
