package com.kro.console.notify;

import com.kro.console.kubernetes.ApiServer;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import com.kro.console.support.KroProperties;
import jakarta.mail.MessagingException;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.stream.Stream;
import org.springframework.mail.MailException;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

/** Hands a message to Microsoft Teams or to a mail server. Failures say what went wrong without repeating a secret. */
@Component
public class Channels {
    /** Where Teams workflows live. Office 365 connectors, on webhook.office.com, stopped working in May 2026. */
    private static final List<String> TEAMS_HOSTS = List.of(".logic.azure.com", ".api.powerplatform.com");
    private final SettingsStore settings;
    private final KroProperties properties;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();

    public Channels(SettingsStore settings, KroProperties properties) {
        this.settings = settings;
        this.properties = properties;
    }

    public static final class Failed extends Exception {
        Failed(String message) {
            super(message);
        }
    }

    /** Checks a webhook address before it is stored and returns its host. */
    public String webhookHost(String typed) {
        try {
            URI uri = URI.create(typed.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
            if (host.endsWith("webhook.office.com")) {
                throw ApiException.badRequest("Microsoft switched these webhooks off in May 2026. Create one with the Workflows app in Teams instead.");
            }
            boolean local = !properties.production() && List.of("localhost", "127.0.0.1").contains(host);
            boolean known = Stream.concat(TEAMS_HOSTS.stream(), settings.limits().webhookHosts().stream()).anyMatch(h -> h.startsWith(".") || h.startsWith("*.") ? host.endsWith(h.replace("*", "").toLowerCase()) : host.equals(h.toLowerCase()));
            if (local || known && "https".equalsIgnoreCase(uri.getScheme()) && uri.getRawUserInfo() == null) {
                return host;
            }
        } catch (IllegalArgumentException e) {
            // explained below
        }
        throw ApiException.badRequest("Paste the whole address that the Workflows app in Teams shows. It starts with https:// and is on logic.azure.com or api.powerplatform.com.");
    }

    public void teams(Message m) throws Failed {
        SettingsStore.Teams t = settings.teams();
        if (t.webhook() == null) {
            throw new Failed("No Teams webhook is set.");
        }
        HttpRequest request = HttpRequest.newBuilder(URI.create(settings.open(SettingsStore.TEAMS, t.webhook()))).timeout(Duration.ofSeconds(15)).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(Json.write(card(m)))).build();
        try {
            int status = http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status / 100 != 2) {
                throw new Failed("Teams answered " + status + (status == 401 || status == 403 || status == 404 ? ". The workflow may have been deleted or turned off." : "."));
            }
        } catch (IOException e) {
            throw new Failed("The backend cannot reach " + t.host() + ".");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Failed("Stopped while sending.");
        }
    }

    private Map<String, Object> card(Message m) {
        List<Object> body = new ArrayList<>();
        body.add(Map.of("type", "TextBlock", "text", plain(m.title()), "weight", "Bolder", "size", "Medium", "wrap", true));
        if (!m.text().isBlank()) {
            body.add(Map.of("type", "TextBlock", "text", plain(m.text()).replace("\n", "\n\n"), "wrap", true));
        }
        if (!m.facts().isEmpty()) {
            body.add(Map.of("type", "FactSet", "facts", m.facts().entrySet().stream().map(e -> Map.of("title", e.getKey(), "value", plain(e.getValue()))).toList()));
        }
        Map<String, Object> card = new LinkedHashMap<>(Map.of("$schema", "http://adaptivecards.io/schemas/adaptive-card.json", "type", "AdaptiveCard", "version", "1.4", "body", body));
        String link = link(m);
        if (!link.isEmpty()) {
            card.put("actions", List.of(Map.of("type", "Action.OpenUrl", "title", "Open the console", "url", link)));
        }
        return Map.of("type", "message", "attachments", List.of(Map.of("contentType", "application/vnd.microsoft.card.adaptive", "content", card)));
    }

    /** Cards understand Markdown links. A name or reason somebody typed must not become one. */
    private static String plain(String s) {
        return s.replace("](", "] (");
    }

    private String link(Message m) {
        String address = settings.notices().address();
        return address == null || address.isBlank() ? "" : address + "/#" + m.path();
    }

    /** to is one person, or null for the addresses in the settings. */
    public void email(Message m, String to) throws Failed {
        SettingsStore.Email e = settings.email();
        List<String> receivers = to == null ? e.to() : List.of(to);
        if (e.host().isBlank() || receivers.isEmpty()) {
            throw new Failed("No mail server or no receiver is set.");
        }
        try {
            ApiServer.reachable(e.host());
        } catch (ApiException x) {
            throw new Failed(x.getMessage());
        }
        JavaMailSenderImpl sender = new JavaMailSenderImpl();
        sender.setHost(e.host());
        sender.setPort(e.port());
        sender.setDefaultEncoding("UTF-8");
        Properties p = sender.getJavaMailProperties();
        for (String limit : List.of("connectiontimeout", "timeout", "writetimeout")) {
            p.put("mail.smtp." + limit, "10000");
        }
        p.put("mail.smtp.starttls.enable", String.valueOf(e.security().equals("starttls")));
        p.put("mail.smtp.starttls.required", String.valueOf(e.security().equals("starttls")));
        p.put("mail.smtp.ssl.enable", String.valueOf(e.security().equals("tls")));
        p.put("mail.smtp.ssl.checkserveridentity", "true");
        if (e.user() != null && !e.user().isBlank()) {
            p.put("mail.smtp.auth", "true");
            sender.setUsername(e.user());
            sender.setPassword(settings.open(SettingsStore.EMAIL, e.password()));
        }
        try {
            var mail = sender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(mail, "UTF-8");
            helper.setFrom(e.from());
            helper.setTo(receivers.toArray(String[]::new));
            helper.setSubject("[KRO Console] " + m.title().replaceAll("\\s+", " "));
            helper.setText(text(m));
            sender.send(mail);
        } catch (MailException | MessagingException x) {
            Throwable cause = x;
            while (cause.getCause() != null) {
                cause = cause.getCause();
            }
            throw new Failed("The mail server did not take the message: " + String.valueOf(cause.getMessage()).strip());
        }
    }

    private String text(Message m) {
        StringBuilder out = new StringBuilder(m.title()).append("\n\n");
        if (!m.text().isBlank()) {
            out.append(m.text()).append("\n\n");
        }
        m.facts().forEach((k, v) -> out.append(k).append(": ").append(v).append("\n"));
        String link = link(m);
        return link.isEmpty() ? out.toString() : out.append("\nOpen the console: ").append(link).append("\n").toString();
    }
}
