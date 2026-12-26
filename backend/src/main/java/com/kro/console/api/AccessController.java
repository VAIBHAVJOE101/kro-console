package com.kro.console.api;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Grant;
import com.kro.console.access.GrantService;
import com.kro.console.access.Guard;
import com.kro.console.access.Person;
import com.kro.console.access.Role;
import com.kro.console.access.Scope;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.security.GitHubAccess;
import com.kro.console.support.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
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

/** Grants, roles and the access checker. */
@RestController
@RequestMapping("/api/access")
class AccessController {
    private final AccessStore store;
    private final AccessPolicy policy;
    private final Guard guard;
    private final AuditLog audit;
    private final ClusterStore clusters;
    private final GrantService grants;

    AccessController(AccessStore store, AccessPolicy policy, Guard guard, AuditLog audit, ClusterStore clusters, GrantService grants) {
        this.grants = grants;
        this.store = store;
        this.policy = policy;
        this.guard = guard;
        this.audit = audit;
        this.clusters = clusters;
    }

    record Overview(List<Grant> grants, List<Role> roles, List<Person> people, List<String> groups) {}

    @GetMapping
    Overview overview(Actor a) {
        guard.platformSomewhere(a, "iam", "manage access");
        List<Person> people = store.people();
        List<Grant> grants = store.grants();
        List<String> groups = Stream.concat(people.stream().flatMap(p -> p.groups().stream()), grants.stream().filter(g -> g.who().startsWith("group:")).map(g -> g.who().substring(6))).distinct().sorted().toList();
        return new Overview(grants, store.roles(), people, groups);
    }

    record NewGrant(@NotBlank @Size(max = 290) String who, @NotBlank String role, @NotNull Scope scope, @Min(1) Integer hours, @Size(max = 500) String reason) {}

    @PostMapping("/grants")
    @ResponseStatus(HttpStatus.CREATED)
    Grant grant(Actor a, @Valid @RequestBody NewGrant body) {
        return grants.grant(a, body.who, body.role, body.scope, body.hours, body.reason);
    }

    @DeleteMapping("/grants/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void revoke(Actor a, @PathVariable String id) {
        Grant g = store.grants().stream().filter(x -> x.id().equals(id)).findFirst().orElseThrow(() -> ApiException.notFound("This grant is already gone."));
        if (GitHubAccess.manages(g)) {
            throw ApiException.conflict("This is the default role of a GitHub organization. Change it in Settings.");
        }
        if (lastAdmin(g)) {
            throw ApiException.conflict("This is the last permanent organization-wide admin grant. Add another before revoking it.");
        }
        grants.revoke(a, g);
    }

    private boolean lastAdmin(Grant g) {
        return permanentAdmin(g) && store.grants().stream().filter(AccessController::permanentAdmin).count() < 2;
    }

    private static boolean permanentAdmin(Grant g) {
        return g.role().equals(Role.ADMIN) && g.scope().wholeOrganization() && g.expires() == null;
    }

    record RoleBody(@NotBlank @Size(max = 100) String name, @Size(max = 500) String description, @NotNull Map<String, List<String>> permissions, @NotNull List<String> platform) {}

    @PostMapping("/roles")
    @ResponseStatus(HttpStatus.CREATED)
    Role create(Actor a, @Valid @RequestBody RoleBody body) {
        guard.platform(a, "iam", Target.PLATFORM, "create role " + body.name);
        return save(a, UUID.randomUUID().toString(), body, "Created role " + body.name.trim(), null);
    }

    @PutMapping("/roles/{id}")
    Role change(Actor a, @PathVariable String id, @Valid @RequestBody RoleBody body) {
        Role old = custom(a, id, "change");
        return save(a, id, body, "Changed role " + old.name(), old);
    }

    private Role save(Actor a, String id, RoleBody body, String text, Role old) {
        if (store.roles().stream().anyMatch(r -> !r.id().equals(id) && r.name().equalsIgnoreCase(body.name.trim()))) {
            throw ApiException.conflict("Another role already has this name.");
        }
        Role role = new Role(id, body.name.trim(), body.description == null ? "" : body.description.trim(), false, body.permissions, body.platform).cleaned();
        store.save(role);
        audit.append(AuditEvent.by(a).access(text).diff(old == null ? "" : com.kro.console.support.Json.yaml(describe(old)), com.kro.console.support.Json.yaml(describe(role))).build());
        return role;
    }

    private static Map<String, Object> describe(Role r) {
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("name", r.name());
        r.permissions().forEach((group, verbs) -> out.put(group, String.join(", ", verbs)));
        out.put("platform", String.join(", ", r.platform()));
        return out;
    }

    private Role custom(Actor a, String id, String verb) {
        Role role = store.role(id).orElseThrow(() -> ApiException.notFound("There is no such role."));
        guard.platform(a, "iam", Target.PLATFORM, verb + " role " + role.name());
        if (role.builtIn()) {
            throw ApiException.conflict("Built-in roles cannot be changed. Duplicate this one instead.");
        }
        return role;
    }

    @DeleteMapping("/roles/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(Actor a, @PathVariable String id) {
        Role role = custom(a, id, "delete");
        if (store.grants().stream().anyMatch(g -> g.role().equals(id))) {
            throw ApiException.conflict("This role is still granted to someone. Revoke those grants first.");
        }
        store.deleteRole(id);
        audit.append(AuditEvent.by(a).access("Deleted role " + role.name()).build());
    }

    record Question(@NotBlank String person, @NotBlank String verb, String group, @NotNull Scope scope) {}

    record Reason(Grant grant, String role, boolean covers, boolean allows) {}

    record Answer(boolean allowed, String text, List<Reason> considered) {}

    @PostMapping("/check")
    Answer check(Actor a, @Valid @RequestBody Question q) {
        guard.platformSomewhere(a, "iam", "check access");
        Person p = store.person(q.person).orElseThrow(() -> ApiException.notFound("There is no such person."));
        Scope s = q.scope;
        String sub = clusters.cluster(s.cluster()).map(ClusterStore.Cluster::subscription).orElse(s.sub());
        String owner = s.kind().equals("Pod") ? s.name().replaceFirst("(-[a-z0-9]{6,10})?-[a-z0-9]+$", "") : "";
        AccessPolicy.Decision d = policy.decide(p, q.verb, q.group == null ? "" : q.group, new Target(sub, s.cluster(), s.ns(), s.kind(), s.name(), owner));
        return new Answer(d.allowed(), d.explain(), d.steps().stream().map(x -> new Reason(x.grant(), x.role().name(), x.covers(), x.allows())).toList());
    }
}
