package com.kro.console;

import com.kro.console.support.Json;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;

/** A small HTTP server that answers like a Kubernetes API server, and like Prometheus. */
class FakeCluster implements AutoCloseable {
    record Call(String method, String path, String query, String body) {}

    record Answer(int status, String body) {}

    final List<Call> calls = new CopyOnWriteArrayList<>();
    final Map<String, Answer> answers = new ConcurrentHashMap<>();
    volatile String token; // when set, every request must carry it
    private final HttpServer server;

    FakeCluster() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", x -> {
            String body = new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            String path = x.getRequestURI().getPath();
            calls.add(new Call(x.getRequestMethod(), path, String.valueOf(x.getRequestURI().getQuery()), body));
            Answer a = token != null && !("Bearer " + token).equals(x.getRequestHeaders().getFirst("Authorization")) ? new Answer(401, "{\"kind\":\"Status\",\"code\":401,\"message\":\"Unauthorized\"}")
                    : answers.get(x.getRequestMethod() + " " + path);
            if (a == null) {
                a = new Answer(404, Json.write(Map.of("kind", "Status", "apiVersion", "v1", "status", "Failure", "message", path + " not found", "code", 404)));
            }
            byte[] out = a.body.getBytes(StandardCharsets.UTF_8);
            x.getResponseHeaders().add("Content-Type", path.endsWith("/log") ? "text/plain" : "application/json");
            x.sendResponseHeaders(a.status, out.length == 0 ? -1 : out.length);
            x.getResponseBody().write(out);
            x.close();
        });
        server.start();
        on("GET /version", Map.of("gitVersion", "v1.35.2"));
        on("GET /apis", Map.of("groups", List.of(group("apps", "v1"), group("batch", "v1"), group("example.com", "v1beta1"), group("broken.io", "v1"), group("metrics.k8s.io", "v1beta1"))));
        on("GET /api/v1", resources(resource("Pod", "pods", true), resource("Node", "nodes", false), resource("Namespace", "namespaces", false), resource("Secret", "secrets", true), Map.of("name", "pods/log", "kind", "Pod", "verbs", List.of("get"))));
        on("GET /apis/apps/v1", resources(resource("Deployment", "deployments", true), resource("ReplicaSet", "replicasets", true)));
        on("GET /apis/batch/v1", resources(resource("CronJob", "cronjobs", true), resource("Job", "jobs", true)));
        on("GET /apis/example.com/v1beta1", resources(resource("Backup", "backups", true)));
        answers.put("GET /apis/broken.io/v1", new Answer(503, "{}"));
    }

    void on(String request, Object answer) {
        answers.put(request, new Answer(200, answer instanceof String s ? s : Json.write(answer)));
    }

    String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private static Map<String, Object> group(String name, String version) {
        return Map.of("name", name, "preferredVersion", Map.of("groupVersion", name + "/" + version, "version", version));
    }

    private static Map<String, Object> resource(String kind, String plural, boolean namespaced) {
        return Map.of("name", plural, "kind", kind, "namespaced", namespaced, "verbs", List.of("get", "list", "create", "update", "delete"));
    }

    @SafeVarargs
    private static Map<String, Object> resources(Map<String, Object>... all) {
        return Map.of("resources", List.of(all));
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
