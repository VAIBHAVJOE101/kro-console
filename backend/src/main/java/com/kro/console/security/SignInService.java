package com.kro.console.security;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Grant;
import com.kro.console.access.Person;
import com.kro.console.access.Role;
import com.kro.console.access.Scope;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.KroProperties;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.stereotype.Service;

/** Checks passwords and starts sessions. OAuth sign-ins arrive here after the provider has vouched for the person. */
@Service
public class SignInService {
    private final AccessStore store;
    private final AuditLog audit;
    private final PasswordEncoder encoder;
    private final KroProperties properties;
    private final CurrentActor current;
    private final SettingsStore settings;
    private final HttpSessionSecurityContextRepository sessions = new HttpSessionSecurityContextRepository();
    private final JdbcClient db;
    private final String nobody;

    public SignInService(AccessStore store, AuditLog audit, PasswordEncoder encoder, KroProperties properties, CurrentActor current, JdbcClient db, SettingsStore settings) {
        this.settings = settings;
        this.db = db;
        this.store = store;
        this.audit = audit;
        this.encoder = encoder;
        this.properties = properties;
        this.current = current;
        nobody = encoder.encode(UUID.randomUUID().toString());
    }

    private Duration lockout() {
        return Duration.ofMinutes(settings.sessions().lockoutMinutes());
    }

    private boolean locked(String key, int max) {
        return db.sql("select count(*) from signin_failure where id = ? and failures >= ? and last_at > ?").param(hash(key)).param(max).param(Timestamp.from(Instant.now().minus(lockout()))).query(Integer.class).single() > 0;
    }

    private void failed(String key) {
        Timestamp stale = Timestamp.from(Instant.now().minus(lockout()));
        db.sql("delete from signin_failure where last_at < ?").param(stale).update();
        Timestamp now = Timestamp.from(Instant.now());
        db.sql("insert into signin_failure (id, failures, last_at) values (?, 0, ?) on conflict do nothing").param(hash(key)).param(now).update();
        db.sql("update signin_failure set failures = failures + 1, last_at = ? where id = ?").param(now).param(hash(key)).update();
    }

    private static String hash(String key) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public Person withPassword(HttpServletRequest request, HttpServletResponse response, String mail, String password) {
        String key = mail.trim().toLowerCase() + "|" + request.getRemoteAddr();
        String address = "|" + request.getRemoteAddr();
        if (locked(key, settings.sessions().failures()) || locked(address, settings.sessions().addressFailures())) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "Too many attempts. Try again in " + lockout().toMinutes() + " minutes.");
        }
        Person person = store.withMail(mail.trim()).stream().filter(p -> current.enabled(p) && store.passwordHash(p.id()).isPresent()).findFirst().orElse(null);
        // An unknown address costs as much time as a wrong password, so neither can be told from the other.
        boolean ok = encoder.matches(password, person == null ? nobody : store.passwordHash(person.id()).orElse(nobody));
        if (person == null || !ok) {
            failed(key);
            failed(address);
            if (person != null) {
                audit.append(AuditEvent.by(new Actor(person, person, request.getRemoteAddr(), "Web console")).auth("Tried to sign in").denied().note("Wrong password").build());
            }
            throw new ApiException(HttpStatus.UNAUTHORIZED, "That email and password do not match an account.");
        }
        db.sql("delete from signin_failure where id = ?").param(hash(key)).update();
        start(request, response, person, "Password");
        return person;
    }

    /** The provider confirmed who this is. login is the name used in KRO_ADMINS. */
    public void withProvider(HttpServletRequest request, HttpServletResponse response, Person person, String login) {
        store.save(person);
        if (properties.auth().admins().stream().anyMatch(a -> a.trim().equalsIgnoreCase(login))) {
            makeAdmin(person);
        }
        start(request, response, person, person.via());
    }

    void refused(HttpServletRequest request, Person person, String why) {
        audit.append(AuditEvent.by(new Actor(person, person, request.getRemoteAddr(), "Web console")).auth("Tried to sign in").denied().note(person.title() + ". " + why).build());
    }

    void makeAdmin(Person person) {
        String who = "user:" + person.id();
        if (store.grants().stream().noneMatch(g -> g.who().equals(who) && g.role().equals(Role.ADMIN) && g.scope().wholeOrganization())) {
            store.add(new Grant(UUID.nameUUIDFromBytes(("admin " + who).getBytes(StandardCharsets.UTF_8)).toString(), who, Role.ADMIN, Scope.EVERYTHING, "Backend configuration", Instant.now(), null));
        }
    }

    private void start(HttpServletRequest request, HttpServletResponse response, Person person, String how) {
        if (request.getSession(false) != null) {
            request.changeSessionId(); // a session id known before sign-in must not stay valid after it
        } else {
            request.getSession(true);
        }
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(person.id(), null, List.of()));
        SecurityContextHolder.setContext(context);
        sessions.saveContext(context, request, response);
        store.seen(person.id());
        audit.append(AuditEvent.by(new Actor(person, person, request.getRemoteAddr(), "Web console")).auth("Signed in").note(how).build());
    }
}
