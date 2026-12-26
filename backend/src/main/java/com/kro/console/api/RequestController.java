package com.kro.console.api;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.GrantService;
import com.kro.console.access.Guard;
import com.kro.console.access.Person;
import com.kro.console.access.Role;
import com.kro.console.access.Scope;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.request.AccessRequest;
import com.kro.console.request.RequestStore;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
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
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Asking for access, and answering. Whoever manages access at the requested scope may answer, except for their own request. */
@RestController
@RequestMapping("/api/requests")
class RequestController {
    private static final int MAX_WAITING = 10;
    private static final int LONGEST = 24 * 365;
    private final RequestStore requests;
    private final SettingsStore settings;
    private final AccessStore access;
    private final AccessPolicy policy;
    private final GrantService grants;
    private final Guard guard;
    private final AuditLog audit;
    private final ClusterStore clusters;
    private final Notifier notifier;

    RequestController(RequestStore requests, SettingsStore settings, AccessStore access, AccessPolicy policy, GrantService grants, Guard guard, AuditLog audit, ClusterStore clusters, Notifier notifier) {
        this.requests = requests;
        this.settings = settings;
        this.access = access;
        this.policy = policy;
        this.grants = grants;
        this.guard = guard;
        this.audit = audit;
        this.clusters = clusters;
        this.notifier = notifier;
    }

    record Row(AccessRequest request, boolean mine, boolean mayAnswer) {}

    record Name(String id, String name) {}

    record Overview(boolean mayRequest, List<Row> requests, List<Role> roles, List<Name> subscriptions) {}

    @GetMapping
    Overview overview(Actor a) {
        List<Row> rows = requests.list().stream().map(r -> new Row(r, r.person().equals(a.person().id()), r.state().equals(AccessRequest.WAITING) && mayAnswer(a, r)))
                .filter(r -> r.mine || manages(a, r.request)).toList();
        boolean may = mayRequest(a);
        boolean needsNames = may || !rows.isEmpty();
        return new Overview(may, rows, needsNames ? access.roles() : List.of(), needsNames ? clusters.subscriptions().stream().map(s -> new Name(s.id(), s.name())).toList() : List.of());
    }

    private boolean mayRequest(Actor a) {
        return !a.viewingAs() && settings.mayRequest(a.person());
    }

    private boolean manages(Actor a, AccessRequest r) {
        Scope s = r.scope();
        return policy.can(a.person(), "iam", "", new Target(s.sub(), s.cluster(), s.ns(), s.kind(), s.name(), ""));
    }

    /** Nobody answers their own request, not even through someone else's eyes. */
    private boolean mayAnswer(Actor a, AccessRequest r) {
        return manages(a, r) && !r.person().equals(a.real().id()) && !r.person().equals(a.person().id());
    }

    record NewRequest(@NotBlank String role, @NotNull Scope scope, @Min(1) @Max(LONGEST) Integer hours, @Size(max = 300) String wanted, @NotBlank @Size(max = 500) String reason) {}

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    synchronized AccessRequest ask(Actor a, @Valid @RequestBody NewRequest body) {
        if (!mayRequest(a)) {
            audit.append(AuditEvent.by(a).access("Tried to request access").denied().build());
            throw ApiException.forbidden(a.viewingAs() ? "Stop viewing as someone else before you request access." : "You cannot request access here. Ask an administrator directly.");
        }
        Role role = access.role(body.role).orElseThrow(() -> ApiException.badRequest("There is no such role."));
        Scope scope = grants.checked(body.scope);
        Person p = a.person();
        if (policy.grantsOf(p).stream().anyMatch(g -> g.role().equals(role.id()) && g.scope().equals(scope))) {
            throw ApiException.conflict("You already have " + role.name() + " there.");
        }
        List<AccessRequest> waiting = requests.list().stream().filter(r -> r.state().equals(AccessRequest.WAITING) && r.person().equals(p.id())).toList();
        if (waiting.stream().anyMatch(r -> r.role().equals(role.id()) && r.scope().equals(scope))) {
            throw ApiException.conflict("You already asked for this. It is waiting for an answer.");
        }
        if (waiting.size() >= MAX_WAITING) {
            throw ApiException.conflict("You have " + MAX_WAITING + " requests waiting. Withdraw one first.");
        }
        String wanted = body.wanted == null || body.wanted.isBlank() ? null : body.wanted.trim();
        AccessRequest r = new AccessRequest(UUID.randomUUID().toString(), p.id(), p.name(), role.id(), scope, body.hours, wanted, body.reason.trim(), AccessRequest.WAITING, Instant.now(), null, null, null);
        requests.add(r);
        audit.append(event(a, r, "Requested " + role.name()).note(scope.describe() + ". " + r.reason()).build());
        Map<String, String> facts = facts(r, role);
        if (wanted != null) {
            facts.put("Wants to", wanted);
        }
        facts.put("Reason", r.reason());
        notifier.send(Notifier.REQUESTS, new Message(p.name() + " requests " + role.name(), "Approve or deny it on the Access page.", facts, "/access/requests"));
        return r;
    }

    private Map<String, String> facts(AccessRequest r, Role role) {
        Map<String, String> facts = new LinkedHashMap<>();
        facts.put("Role", role.name());
        facts.put("Scope", grants.describe(r.scope()));
        facts.put("For", r.hours() == null ? "No end date" : r.hours() % 24 == 0 ? r.hours() / 24 + (r.hours() == 24 ? " day" : " days") : r.hours() + (r.hours() == 1 ? " hour" : " hours"));
        return facts;
    }

    private static AuditEvent.Builder event(Actor a, AccessRequest r, String text) {
        return AuditEvent.by(a).access(text).on(r.scope().cluster(), r.scope().ns(), r.scope().kind(), r.scope().name());
    }

    /** The one who answers may give a different role or a shorter time than was asked for. */
    record Approval(String role, @Min(1) @Max(LONGEST) Integer hours, @Size(max = 500) String answer) {}

    @PostMapping("/{id}/approve")
    void approve(Actor a, @PathVariable String id, @Valid @RequestBody Approval body) {
        AccessRequest r = answerable(a, id, "approve");
        Role role = access.role(body.role == null || body.role.isBlank() ? r.role() : body.role).orElseThrow(() -> ApiException.badRequest("There is no such role."));
        decide(a, r, AccessRequest.APPROVED, body.answer);
        try {
            grants.grant(a, "user:" + r.person(), role.id(), r.scope(), body.hours, "Requested: " + r.reason());
        } catch (RuntimeException e) {
            requests.reopen(id);
            throw e;
        }
        AccessRequest given = new AccessRequest(r.id(), r.person(), r.personName(), role.id(), r.scope(), body.hours, null, null, null, null, null, null, null);
        tell(a, r, "Your request was approved", facts(given, role), body.answer);
    }

    record Denial(@NotBlank @Size(max = 500) String answer) {}

    @PostMapping("/{id}/deny")
    void deny(Actor a, @PathVariable String id, @Valid @RequestBody Denial body) {
        AccessRequest r = answerable(a, id, "deny");
        decide(a, r, AccessRequest.DENIED, body.answer);
        Role role = access.role(r.role()).orElse(null);
        String name = role == null ? r.role() : role.name();
        audit.append(event(a, r, "Denied the request of " + r.personName() + " for " + name).note(body.answer.trim()).build());
        tell(a, r, "Your request was denied", role == null ? new LinkedHashMap<>() : facts(r, role), body.answer);
    }

    private AccessRequest answerable(Actor a, String id, String verb) {
        AccessRequest r = requests.find(id).orElseThrow(() -> ApiException.notFound("There is no such request."));
        Scope s = r.scope();
        guard.platform(a, "iam", new Target(s.sub(), s.cluster(), s.ns(), s.kind(), s.name(), ""), verb + " the request of " + r.personName());
        if (!mayAnswer(a, r)) {
            throw ApiException.forbidden("Someone else has to answer your own request.");
        }
        return r;
    }

    private void decide(Actor a, AccessRequest r, String state, String answer) {
        if (!requests.decide(r.id(), state, a.real().name(), answer == null || answer.isBlank() ? null : answer.trim())) {
            throw ApiException.conflict("This request was already answered.");
        }
    }

    private void tell(Actor a, AccessRequest r, String title, Map<String, String> facts, String answer) {
        facts.put("Answered by", a.real().name());
        if (answer != null && !answer.isBlank()) {
            facts.put("Answer", answer.trim());
        }
        access.person(r.person()).ifPresent(p -> notifier.tell(p, new Message(title, "", facts, "/access/requests")));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void withdraw(Actor a, @PathVariable String id) {
        AccessRequest r = requests.find(id).filter(x -> x.person().equals(a.person().id()) && !a.viewingAs()).orElseThrow(() -> ApiException.notFound("There is no such request."));
        decide(a, r, AccessRequest.WITHDRAWN, null);
        audit.append(event(a, r, "Withdrew an access request").build());
    }
}
