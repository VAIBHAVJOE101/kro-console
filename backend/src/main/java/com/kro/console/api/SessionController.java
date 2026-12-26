package com.kro.console.api;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Grant;
import com.kro.console.access.Person;
import com.kro.console.access.Role;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.security.CurrentActor;
import com.kro.console.security.OAuthClients;
import com.kro.console.security.SignInService;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.KroProperties;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Signing in and out, and who the person is. */
@RestController
@RequestMapping("/api")
class SessionController {
    private static final String PUBLISHED_PASSWORD = "kro-sample";
    private final AccessStore store;
    private final AccessPolicy policy;
    private final AuditLog audit;
    private final SignInService signIn;
    private final CurrentActor current;
    private final OAuthClients clients;
    private final KroProperties properties;
    private final SettingsStore settings;

    SessionController(AccessStore store, AccessPolicy policy, AuditLog audit, SignInService signIn, CurrentActor current, OAuthClients clients, KroProperties properties, SettingsStore settings) {
        this.settings = settings;
        this.store = store;
        this.policy = policy;
        this.audit = audit;
        this.signIn = signIn;
        this.current = current;
        this.clients = clients;
        this.properties = properties;
    }

    record SamplePerson(String name, String mail, String title, String via) {}

    record Options(boolean github, boolean entra, List<SamplePerson> samplePeople, String samplePassword) {}

    /** What the sign-in page should offer. The sample password is only told while it is the published one. */
    @GetMapping("/auth/options")
    Options options(CsrfToken csrf) {
        csrf.getToken(); // makes sure the browser holds the cookie before the first POST
        boolean sample = properties.sample().enabled();
        String password = properties.sample().password();
        List<SamplePerson> people = !sample ? List.of() : store.people().stream().filter(p -> p.sample() && !p.service()).map(p -> new SamplePerson(p.name(), p.mail(), p.title(), p.via())).toList();
        return new Options(clients.has(OAuthClients.GITHUB), clients.has(OAuthClients.ENTRA), people, sample && password.equals(PUBLISHED_PASSWORD) ? password : null);
    }

    record Login(@NotBlank @Size(max = 300) String mail, @NotBlank @Size(max = 200) String password) {}

    @PostMapping("/auth/login")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void login(@Valid @RequestBody Login login, HttpServletRequest request, HttpServletResponse response) {
        signIn.withPassword(request, response, login.mail, login.password);
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(Actor a, HttpServletRequest request) {
        audit.append(AuditEvent.by(new Actor(a.real(), a.real(), a.ip(), a.client())).auth("Signed out").build());
        request.getSession().invalidate();
    }

    record Group(String id, String name, List<String> verbs) {}

    record Session(Person person, Person real, boolean viewingAs, boolean mayViewAs, List<Grant> grants, List<Role> roles, List<Group> groups, List<Person> people, boolean sampleData, boolean mayRequest, String currency, SettingsStore.Connection connection) {}

    /** Includes the person's grants and roles, so the page can explain disabled buttons. The server checks again on every call. */
    @GetMapping("/session")
    Session session(Actor a) {
        List<Grant> grants = policy.grantsOf(a.person());
        boolean mayViewAs = current.mayViewAs(a.real());
        List<Role> roles = store.roles().stream().filter(r -> grants.stream().anyMatch(g -> g.role().equals(r.id()))).toList();
        List<Group> groups = Role.GROUPS.entrySet().stream().map(e -> new Group(e.getKey(), Role.GROUP_NAMES.get(e.getKey()), e.getValue())).toList();
        List<Person> people = mayViewAs ? store.people().stream().filter(p -> !p.service() && !p.id().equals(a.real().id())).toList() : List.of();
        return new Session(a.person(), a.real(), a.viewingAs(), mayViewAs, grants, roles, groups, people, properties.sample().enabled(), !a.viewingAs() && settings.mayRequest(a.person()), settings.prices().currency(), settings.connection());
    }

    record ViewAs(@NotBlank String person) {}

    @PostMapping("/session/view-as")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void viewAs(Actor a, @Valid @RequestBody ViewAs body, HttpServletRequest request) {
        Actor self = new Actor(a.real(), a.real(), a.ip(), a.client());
        Person who = store.person(body.person).filter(p -> !p.service()).orElseThrow(() -> ApiException.notFound("There is no such person."));
        if (!current.mayViewAs(a.real())) {
            audit.append(AuditEvent.by(self).access("Tried to view as " + who.name()).denied().build());
            throw ApiException.forbidden("Only people who manage access can view the console as someone else.");
        }
        current.viewAs(request, who.id());
        audit.append(AuditEvent.by(self).access("Started viewing as " + who.name()).build());
    }

    @PostMapping("/session/view-as/delete")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void stopViewAs(Actor a, HttpServletRequest request) {
        current.viewAs(request, null);
        if (a.viewingAs()) {
            audit.append(AuditEvent.by(new Actor(a.real(), a.real(), a.ip(), a.client())).access("Stopped viewing as " + a.person().name()).build());
        }
    }
}
