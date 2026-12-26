package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ResourceService;
import com.kro.console.support.ApiException;
import java.io.Closeable;
import java.io.IOException;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.stream.IntStream;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** Container logs, as a live stream or as text. */
@RestController
@RequestMapping("/api/clusters/{cluster}/logs/{ns}")
class LogController {
    private static final int MAX_PODS = 20;
    private final ResourceService resources;

    LogController(ResourceService resources) {
        this.resources = resources;
    }

    record Line(String pod, String text) {}

    /** One stream for several pods, because browsers allow only a few open connections. */
    @GetMapping(path = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter stream(Actor a, @PathVariable String cluster, @PathVariable String ns, @RequestParam List<String> pod, @RequestParam(defaultValue = "") String container,
                      @RequestParam(defaultValue = "200") int tail, @RequestParam(defaultValue = "false") boolean previous) {
        List<String> pods = few(pod);
        ClusterGateway gateway = resources.openLogs(a, cluster, ns, pods);
        SseEmitter out = new SseEmitter(0L);
        List<Closeable> open = new CopyOnWriteArrayList<>();
        AtomicBoolean ended = new AtomicBoolean();
        Runnable end = () -> {
            ended.set(true);
            open.forEach(LogController::close);
        };
        out.onCompletion(end);
        out.onTimeout(end);
        out.onError(e -> end.run());
        AtomicInteger left = new AtomicInteger(pods.size());
        for (String name : pods) {
            open.add(gateway.logs(new ClusterGateway.LogRequest(ns, name, container, Math.clamp(tail, 1, 5000), previous, !previous, null), line -> send(out, ended, SseEmitter.event().data(new Line(name, line))), () -> {
                if (left.decrementAndGet() == 0) {
                    send(out, ended, SseEmitter.event().name("end").data(""));
                    out.complete();
                }
            }));
        }
        Thread.startVirtualThread(() -> { // a closed browser is only noticed when something is sent
            while (!ended.get()) {
                try {
                    Thread.sleep(15_000);
                } catch (InterruptedException e) {
                    return;
                }
                send(out, ended, SseEmitter.event().comment("still here"));
            }
            open.forEach(LogController::close);
        });
        return out;
    }

    /** ended is true when nothing more will come. */
    record Batch(List<Line> lines, boolean ended) {}

    /**
     * The same without a stream, for proxies that hold streams back. after has, for each pod in the same order, the time of the last
     * line the page has, or nothing. Nothing is remembered between two calls, so any backend can answer.
     */
    @GetMapping("/since")
    Batch since(Actor a, @PathVariable String cluster, @PathVariable String ns, @RequestParam List<String> pod, @RequestParam(defaultValue = "") String container,
                @RequestParam(defaultValue = "200") int tail, @RequestParam(defaultValue = "false") boolean previous, @RequestParam(defaultValue = "") List<String> after) {
        List<String> pods = few(pod);
        ClusterGateway gateway = resources.openLogs(a, cluster, ns, pods);
        List<Line> lines = IntStream.range(0, pods.size()).parallel().boxed().flatMap(i -> {
            Instant last = i < after.size() ? time(after.get(i)) : null;
            List<Line> own = Collections.synchronizedList(new ArrayList<>());
            close(gateway.logs(new ClusterGateway.LogRequest(ns, pods.get(i), container, last == null ? Math.clamp(tail, 1, 5000) : 5000, previous, false, last), line -> {
                Instant at = time(line.split(" ", 2)[0]);
                if (last == null || at != null && at.isAfter(last)) {
                    own.add(new Line(pods.get(i), line));
                }
            }, () -> { }));
            return own.stream();
        }).toList();
        return new Batch(lines, previous);
    }

    private static Instant time(String s) {
        try {
            return s.isEmpty() ? null : Instant.parse(s);
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    private static void send(SseEmitter out, AtomicBoolean ended, SseEmitter.SseEventBuilder event) {
        if (ended.get()) {
            return;
        }
        try {
            out.send(event);
        } catch (IOException | IllegalStateException e) {
            ended.set(true);
        }
    }

    private static List<String> few(List<String> pods) {
        if (pods.isEmpty() || pods.size() > MAX_PODS) {
            throw ApiException.badRequest("Choose between 1 and " + MAX_PODS + " pods.");
        }
        return pods;
    }

    private static void close(Closeable c) {
        try {
            c.close();
        } catch (IOException e) {
            // already gone
        }
    }

    @GetMapping(path = "/text", produces = "text/plain;charset=UTF-8")
    String text(Actor a, @PathVariable String cluster, @PathVariable String ns, @RequestParam String pod, @RequestParam(defaultValue = "") String container,
                @RequestParam(defaultValue = "1000") int tail, @RequestParam(defaultValue = "false") boolean previous) throws InterruptedException {
        ClusterGateway gateway = resources.openLogs(a, cluster, ns, List.of(pod));
        StringBuffer text = new StringBuffer();
        CountDownLatch done = new CountDownLatch(1);
        Closeable c = gateway.logs(new ClusterGateway.LogRequest(ns, pod, container, Math.clamp(tail, 1, 5000), previous, false, null), line -> text.append(line).append('\n'), done::countDown);
        done.await(15, TimeUnit.SECONDS);
        close(c);
        return text.toString();
    }
}
