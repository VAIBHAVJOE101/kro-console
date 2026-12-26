package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.security.CurrentActor;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import java.io.IOException;
import java.util.Map;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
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
    private final Shells shells;
    private final CurrentActor current;

    ShellSocket(Shells shells, CurrentActor current) {
        this.shells = shells;
        this.current = current;
    }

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
            shells.open(raw.getId(), (String) raw.getAttributes().get("login"), actor, cluster, ns, pod, container, bytes -> send(socket, bytes), why -> end(socket, why));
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
        ClusterGateway.Shell shell = shells.get(socket.getId());
        if (shell != null) {
            byte[] bytes = new byte[message.getPayload().remaining()];
            message.getPayload().get(bytes);
            shell.write(bytes);
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession socket, TextMessage message) {
        ClusterGateway.Shell shell = shells.get(socket.getId());
        if (shell != null) {
            Map<String, Object> size = Json.readMap(message.getPayload());
            shell.resize(Math.clamp(K8s.number(size, 80, "columns"), 10, 500), Math.clamp(K8s.number(size, 24, "rows"), 5, 300));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        shells.close(socket.getId());
    }
}
