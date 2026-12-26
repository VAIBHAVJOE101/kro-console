package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceService;
import com.kro.console.security.CurrentActor;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.session.Session;
import org.springframework.session.SessionRepository;
import org.springframework.web.socket.BinaryMessage;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.handler.AbstractWebSocketHandler;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * A shell in a container. Binary messages carry keystrokes and output, text messages carry window sizes.
 * Spring only accepts connections whose Origin is this server, so other sites cannot open one.
 */
@Configuration
@EnableWebSocket
class ShellSocket extends AbstractWebSocketHandler implements WebSocketConfigurer, HandshakeInterceptor {
    private final ResourceService resources;
    private final CurrentActor current;
    private final SessionRepository<?> logins;
    private final Map<String, Open> shells = new ConcurrentHashMap<>();
    private final ScheduledExecutorService checks = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("shell-checks").factory());

    ShellSocket(ResourceService resources, CurrentActor current, SessionRepository<?> logins) {
        this.logins = logins;
        this.resources = resources;
        this.current = current;
        checks.scheduleWithFixedDelay(this::endThoseWithoutAccess, 10, 10, TimeUnit.SECONDS);
    }

    private record Open(WebSocketSession socket, String login, Actor actor, String cluster, String ns, String pod, ClusterGateway.Shell shell, Instant since) {}

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(this, "/api/ws/exec").addInterceptors(this);
    }

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler, Map<String, Object> attributes) {
        var servlet = ((ServletServerHttpRequest) request).getServletRequest();
        attributes.put("actor", current.of(servlet));
        attributes.put("login", servlet.getSession().getId());
        return true;
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response, WebSocketHandler handler, Exception error) {}

    @Override
    public void afterConnectionEstablished(WebSocketSession raw) throws IOException {
        WebSocketSession socket = new ConcurrentWebSocketSessionDecorator(raw, 10_000, 1 << 20);
        Actor actor = (Actor) raw.getAttributes().get("actor");
        var query = UriComponentsBuilder.fromUri(raw.getUri()).build().getQueryParams().toSingleValueMap();
        String cluster = query.getOrDefault("cluster", "");
        String ns = query.getOrDefault("ns", "");
        String pod = query.getOrDefault("pod", "");
        String container = query.getOrDefault("container", "");
        try {
            ClusterGateway gateway = resources.openShell(actor, cluster, ns, pod, container);
            ClusterGateway.Shell shell = gateway.shell(ns, pod, container, bytes -> send(socket, bytes), () -> end(socket, "The shell ended."));
            shells.put(raw.getId(), new Open(socket, (String) raw.getAttributes().get("login"), actor, cluster, ns, pod, shell, Instant.now()));
        } catch (ApiException e) {
            end(socket, e.getMessage());
        }
    }

    private static void send(WebSocketSession socket, byte[] bytes) {
        try {
            if (socket.isOpen()) {
                socket.sendMessage(new BinaryMessage(bytes));
            }
        } catch (IOException e) {
            end(socket, "Connection lost.");
        }
    }

    private static void end(WebSocketSession socket, String reason) {
        try {
            socket.close(CloseStatus.NORMAL.withReason(reason.length() > 120 ? reason.substring(0, 117) + "..." : reason));
        } catch (IOException | IllegalArgumentException e) {
            // already gone
        }
    }

    @Override
    protected void handleBinaryMessage(WebSocketSession socket, BinaryMessage message) {
        Open open = shells.get(socket.getId());
        if (open != null) {
            byte[] bytes = new byte[message.getPayload().remaining()];
            message.getPayload().get(bytes);
            open.shell.write(bytes);
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession socket, TextMessage message) {
        Open open = shells.get(socket.getId());
        if (open != null) {
            Map<String, Object> size = Json.readMap(message.getPayload());
            open.shell.resize(Math.clamp(K8s.number(size, 80, "columns"), 10, 500), Math.clamp(K8s.number(size, 24, "rows"), 5, 300));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        Open open = shells.remove(socket.getId());
        if (open != null) {
            open.shell.close();
            resources.closedShell(open.actor, open.cluster, open.ns, open.pod, open.since);
        }
    }

    /** Signing out or losing the grant ends the shell, not just the page. */
    private void endThoseWithoutAccess() {
        for (Open o : shells.values()) {
            try {
                Session login = logins.findById(o.login); // shared, so signing out on another backend counts too
                if (login == null || current.over(login.getCreationTime().toEpochMilli())) {
                    end(o.socket, "You signed out.");
                } else if (!resources.mayStillExec(o.actor, o.cluster, o.ns, o.pod)) {
                    end(o.socket, "The pod is gone, or you no longer have access to it.");
                }
            } catch (RuntimeException e) { // checked again in ten seconds
                LoggerFactory.getLogger(ShellSocket.class).warn("Could not check a shell: {}", e.getMessage());
            }
        }
    }

    @PreDestroy
    void stop() {
        checks.shutdownNow();
    }
}
