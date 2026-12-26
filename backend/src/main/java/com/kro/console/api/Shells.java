package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ResourceService;
import com.kro.console.security.CurrentActor;
import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.slf4j.LoggerFactory;
import org.springframework.session.Session;
import org.springframework.session.SessionRepository;
import org.springframework.stereotype.Component;

/** The open shells of this backend, whether they travel over a WebSocket or in single requests. */
@Component
class Shells {
    private final ResourceService resources;
    private final CurrentActor current;
    private final SessionRepository<?> logins;
    private final Map<String, Open> open = new ConcurrentHashMap<>();
    private final ScheduledExecutorService checks = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("shell-checks").factory());

    Shells(ResourceService resources, CurrentActor current, SessionRepository<?> logins) {
        this.resources = resources;
        this.current = current;
        this.logins = logins;
        checks.scheduleWithFixedDelay(this::endThoseWithoutAccess, 10, 10, TimeUnit.SECONDS);
    }

    private record Open(Consumer<String> end, String login, Actor actor, String cluster, String ns, String pod, ClusterGateway.Shell shell, Instant since) {}

    /** end is told why a shell is over, for the person to read. login is the session it belongs to. */
    ClusterGateway.Shell open(String id, String login, Actor actor, String cluster, String ns, String pod, String container, Consumer<byte[]> output, Consumer<String> end) {
        ClusterGateway gateway = resources.openShell(actor, cluster, ns, pod, container);
        ClusterGateway.Shell shell = gateway.shell(ns, pod, container, output, () -> end.accept("The shell ended."));
        open.put(id, new Open(end, login, actor, cluster, ns, pod, shell, Instant.now()));
        return shell;
    }

    ClusterGateway.Shell get(String id) {
        Open o = open.get(id);
        return o == null ? null : o.shell;
    }

    void close(String id) {
        Open o = open.remove(id);
        if (o != null) {
            o.shell.close();
            resources.closedShell(o.actor, o.cluster, o.ns, o.pod, o.since);
        }
    }

    /** Signing out or losing the grant ends the shell, not just the page. */
    private void endThoseWithoutAccess() {
        for (Open o : open.values()) {
            try {
                Session login = logins.findById(o.login); // shared, so signing out on another backend counts too
                if (login == null || current.over(login.getCreationTime().toEpochMilli())) {
                    o.end.accept("You signed out.");
                } else if (!resources.mayStillExec(o.actor, o.cluster, o.ns, o.pod)) {
                    o.end.accept("The pod is gone, or you no longer have access to it.");
                }
            } catch (RuntimeException e) { // checked again in ten seconds
                LoggerFactory.getLogger(Shells.class).warn("Could not check a shell: {}", e.getMessage());
            }
        }
    }

    @PreDestroy
    void stop() {
        checks.shutdownNow();
    }
}
