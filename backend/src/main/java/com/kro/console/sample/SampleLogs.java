package com.kro.console.sample;

import com.kro.console.cluster.K8s;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;

/** Believable log lines for sample pods. The same pod and moment always give the same line. */
final class SampleLogs {
    private static final List<String> OUT_OF_MEMORY = List.of(
            "INFO  starting checkout-api version=4.18.0", "INFO  config loaded LOG_LEVEL=info LISTEN_PORT=8080",
            "INFO  connected to checkout-redis:6379", "INFO  loading price rules into memory (new in 4.18.0)",
            "WARN  heap at 171Mi of 256Mi limit after loading 412000 price rules", "INFO  listening on :8080",
            "INFO  POST /v2/cart/checkout 201 88ms", "WARN  heap at 233Mi of 256Mi limit, collector running continuously",
            "ERROR POST /v2/cart/checkout 503 4102ms request aborted, allocation stalled",
            "FATAL runtime: out of memory: cannot allocate 16777216-byte block");

    private SampleLogs() {}

    static List<String> history(Map<String, Object> pod, int tail, boolean previous) {
        String waiting = K8s.waitingReason(pod);
        if (waiting.equals("ImagePullBackOff") || waiting.equals("ContainerCreating")) {
            return List.of();
        }
        long now = System.currentTimeMillis();
        List<String> out = new ArrayList<>();
        if (previous || waiting.equals("CrashLoopBackOff")) {
            for (int i = 0; i < OUT_OF_MEMORY.size(); i++) {
                out.add(Instant.ofEpochMilli(now - 118_000 + i * 1900L + (i > 6 ? 14_000 : 0)) + " " + OUT_OF_MEMORY.get(i));
            }
            return out;
        }
        for (int i = Math.min(tail, 1000); i > 0; i--) {
            out.add(line(pod, now - i * 1700L));
        }
        return out;
    }

    static String line(Map<String, Object> pod, long t) {
        String app = K8s.text(pod, "spec", "containers", 0, "name");
        Random r = new Random(SampleMetrics.hash(K8s.name(pod) + t));
        double x = r.nextDouble();
        String trace = " trace=" + Integer.toHexString(r.nextInt()) + Integer.toHexString(r.nextInt());
        String text;
        if (app.contains("redis")) {
            text = "INFO  " + pick(r, "Background saving started", "DB saved on disk", "1 changes in 3600 seconds. Saving...", "Replica asks for synchronization");
        } else if (app.matches(".*(kafka|search|prometheus|loki|tempo).*")) {
            text = (x > .95 ? "WARN  " : "INFO  ") + pick(r, "Compacted segment 000004182 in 212ms", "WAL segment loaded segment=812 maxSegment=814",
                    "Rolled new log segment at offset 8812004", "Checkpoint complete duration=1.21s", "Flushed 4211 chunks");
        } else {
            String method = r.nextInt(4) == 0 ? "POST" : "GET";
            String url = app.contains("checkout") ? pick(r, "/v2/cart/checkout", "/v2/orders", "/v2/shipping/quote")
                    : app.contains("pay") ? pick(r, "/v1/intents", "/v1/refunds", "/v1/methods") : pick(r, "/api/items", "/api/search", "/healthz", "/api/session");
            int ms = (int) (12 + r.nextDouble() * r.nextDouble() * 420);
            text = x > .985 ? "ERROR " + method + " " + url + " 502 " + ms * 9 + "ms upstream connect error" + trace
                    : x > .94 ? "WARN  slow query took " + ms * 6 + "ms pool=primary" + trace
                    : x > .86 ? "DEBUG cache hit ratio=0." + (800 + r.nextInt(190)) + " keys=" + r.nextInt(9000)
                    : "INFO  " + method + " " + url + (method.equals("POST") ? " 201 " : " 200 ") + ms + "ms" + trace;
        }
        return Instant.ofEpochMilli(t) + " " + text;
    }

    private static String pick(Random r, String... options) {
        return options[r.nextInt(options.length)];
    }
}
