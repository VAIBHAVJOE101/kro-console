package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.support.ApiException;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.Arrays;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * A shell without a WebSocket, for proxies that only pass single requests. The page asks for output again and again, and an
 * answer waits until there is some. The shell lives in this backend, so with several of them the proxy has to keep a person on one.
 */
@RestController
@RequestMapping("/api/shell")
class ShellController {
    private static final int KEEP = 1 << 20;
    private static final long WAIT = 10_000;
    private static final long ABANDONED = 45_000;
    private final Shells shells;
    private final Map<String, Polled> polled = new ConcurrentHashMap<>();
    private final ScheduledExecutorService sweep = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("shell-sweep").factory());

    ShellController(Shells shells) {
        this.shells = shells;
        sweep.scheduleWithFixedDelay(() -> polled.forEach((id, p) -> {
            if (p.abandoned()) {
                close(id);
            }
        }), 10, 10, TimeUnit.SECONDS);
    }

    /** Output that the page has not confirmed yet. start is the position of its first byte since the shell began. */
    private static final class Polled {
        private final String login;
        private byte[] bytes = new byte[0];
        private long start;
        private String ended;
        private long asked = System.currentTimeMillis();

        Polled(String login) {
            this.login = login;
        }

        synchronized void add(byte[] more) {
            byte[] all = Arrays.copyOf(bytes, bytes.length + more.length);
            System.arraycopy(more, 0, all, bytes.length, more.length);
            int over = Math.max(0, all.length - KEEP); // the oldest output is given up when the page cannot keep up
            bytes = over == 0 ? all : Arrays.copyOfRange(all, over, all.length);
            start += over;
            notifyAll();
        }

        synchronized void end(String why) {
            if (ended == null) {
                ended = why;
            }
            notifyAll();
        }

        synchronized Output after(long from) throws InterruptedException {
            asked = System.currentTimeMillis();
            int seen = (int) Math.clamp(from - start, 0, bytes.length);
            bytes = Arrays.copyOfRange(bytes, seen, bytes.length);
            start += seen;
            long until = asked + WAIT;
            for (long left = WAIT; bytes.length == 0 && ended == null && left > 0; left = until - System.currentTimeMillis()) {
                wait(left);
            }
            asked = System.currentTimeMillis();
            return new Output(bytes.clone(), start + bytes.length, ended);
        }

        synchronized boolean abandoned() {
            return System.currentTimeMillis() - asked > ABANDONED;
        }
    }

    record Start(@NotNull String cluster, @NotNull String ns, @NotNull String pod, @NotNull String container) {}

    record Started(String id) {}

    /** bytes travel as base64. next is what the page sends as from the next time. */
    record Output(byte[] bytes, long next, String ended) {}

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Started open(Actor a, @Valid @RequestBody Start body, HttpServletRequest request) {
        String id = UUID.randomUUID().toString();
        Polled p = new Polled(request.getSession().getId());
        shells.open(id, p.login, a, body.cluster, body.ns, body.pod, body.container, p::add, p::end);
        polled.put(id, p);
        return new Started(id);
    }

    /** Only the session that opened a shell can use it. */
    private Polled own(String id, HttpServletRequest request) {
        Polled p = polled.get(id);
        if (p == null || !p.login.equals(request.getSession().getId())) {
            throw ApiException.notFound("This shell is not open here any more. If this happens right after opening one, the proxy has to keep each person on the same backend.");
        }
        return p;
    }

    record From(long from) {}

    @PostMapping("/{id}/output")
    Output output(Actor a, @PathVariable String id, @RequestBody From body, HttpServletRequest request) throws InterruptedException {
        Output out = own(id, request).after(body.from);
        if (out.ended != null && out.bytes.length == 0) {
            close(id);
        }
        return out;
    }

    /** Any part may be left out. */
    record Input(@Size(max = 200_000) byte[] bytes, Integer columns, Integer rows) {}

    @PostMapping("/{id}/input")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void input(Actor a, @PathVariable String id, @Valid @RequestBody Input body, HttpServletRequest request) {
        own(id, request);
        ClusterGateway.Shell shell = shells.get(id);
        if (shell == null) {
            return;
        }
        if (body.columns != null && body.rows != null) {
            shell.resize(Math.clamp(body.columns, 10, 500), Math.clamp(body.rows, 5, 300));
        }
        if (body.bytes != null && body.bytes.length > 0) {
            shell.write(body.bytes);
        }
    }

    @PostMapping("/{id}/close")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void close(Actor a, @PathVariable String id, HttpServletRequest request) {
        own(id, request);
        close(id);
    }

    private void close(String id) {
        polled.remove(id);
        shells.close(id);
    }

    @PreDestroy
    void stop() {
        sweep.shutdownNow();
    }
}
