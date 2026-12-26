package com.kro.console.security;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Person;
import com.kro.console.access.Target;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.KroProperties;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.time.Duration;
import java.time.Instant;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** Turns the signed-in session into the person whose permissions apply. */
@Component
public class CurrentActor {
    private static final String VIEW_AS = "kro.viewAs";
    private final AccessStore store;
    private final AccessPolicy policy;
    private final KroProperties properties;
    private final SettingsStore settings;

    public CurrentActor(AccessStore store, AccessPolicy policy, KroProperties properties, SettingsStore settings) {
        this.settings = settings;
        this.store = store;
        this.policy = policy;
        this.properties = properties;
    }

    public Actor of(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        // Open pages refresh themselves, so an idle timeout alone would never end a session.
        if (session != null && over(session.getCreationTime())) {
            session.invalidate();
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Your session has ended. Sign in again.");
        }
        int idle = settings.sessions().idleMinutes() * 60;
        if (session != null && session.getMaxInactiveInterval() != idle) {
            session.setMaxInactiveInterval(idle);
        }
        String id = request.getUserPrincipal() == null ? "" : request.getUserPrincipal().getName();
        Person real = store.person(id).filter(this::enabled).orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Sign in to continue."));
        if (real.lastSeen() == null || real.lastSeen().plus(Duration.ofMinutes(1)).isBefore(Instant.now())) {
            store.seen(real.id());
        }
        String as = session == null ? null : (String) session.getAttribute(VIEW_AS);
        // Checked each time, so losing the right to manage access also ends the borrowed view.
        Person person = as != null && mayViewAs(real) ? store.person(as).orElse(real) : real;
        String client = "terminal".equals(request.getHeader("X-Kro-Client")) ? "Web terminal" : "Web console";
        return new Actor(person, real, request.getRemoteAddr(), client);
    }

    public boolean over(long sessionStart) {
        return Instant.ofEpochMilli(sessionStart).plus(Duration.ofHours(settings.sessions().hours())).isBefore(Instant.now());
    }

    /** The invented people stop working the moment sample data is turned off. */
    boolean enabled(Person p) {
        return !p.service() && (!p.sample() || properties.sample().enabled());
    }

    public boolean mayViewAs(Person real) {
        return policy.can(real, "iam", "", Target.PLATFORM);
    }

    public void viewAs(HttpServletRequest request, String personId) {
        request.getSession().setAttribute(VIEW_AS, personId);
    }
}
