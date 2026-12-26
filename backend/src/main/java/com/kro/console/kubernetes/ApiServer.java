package com.kro.console.kubernetes;

import com.kro.console.cluster.K8s;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import com.kro.console.support.KroProperties;
import java.io.ByteArrayInputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Checks what people type when they connect a cluster by address and token. */
@Component
public class ApiServer {
    private final KroProperties properties;
    private final SettingsStore settings;

    public ApiServer(KroProperties properties, SettingsStore settings) {
        this.settings = settings;
        this.properties = properties;
    }

    /** What a service account token says about itself. It is not verified here; the API server does that. */
    public record TokenFacts(String account, Instant expiresAt) {}

    /** The address without a trailing slash. Anything that could send the token somewhere unintended is refused. */
    public String address(String typed) {
        URI uri;
        try {
            uri = URI.create(typed == null ? "" : typed.trim());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("The API server address is not a valid URL.");
        }
        String host = uri.getHost();
        if (host == null || uri.getScheme() == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw ApiException.badRequest("Enter the API server address as https://host:port.");
        }
        List<String> allowed = settings.limits().allowedServers();
        if (!allowed.isEmpty() && allowed.stream().noneMatch(p -> matches(p.trim(), host))) {
            throw ApiException.badRequest("The backend is not allowed to connect to " + host + ". An administrator can allow it under Settings, System.");
        }
        boolean loopback = reachable(host);
        if (!"https".equalsIgnoreCase(uri.getScheme()) && !("http".equalsIgnoreCase(uri.getScheme()) && loopback && !properties.production())) {
            throw ApiException.badRequest("The API server address must start with https://, because the token is sent to it.");
        }
        return uri.toString().replaceAll("/+$", "");
    }

    /** Cloud metadata services live on link-local addresses. They hand out credentials, so they are never contacted. */
    public static boolean reachable(String host) {
        try {
            boolean loopback = true;
            for (InetAddress a : InetAddress.getAllByName(host)) {
                if (a.isLinkLocalAddress() || a.isAnyLocalAddress() || a.isMulticastAddress() || a.getHostAddress().startsWith("fd00:ec2:")) {
                    throw ApiException.badRequest("The backend does not connect to " + host + ".");
                }
                loopback &= a.isLoopbackAddress();
            }
            return loopback;
        } catch (UnknownHostException e) {
            throw ApiException.badRequest("The backend cannot find a server called " + host + ". Check the address and the backend's DNS.");
        }
    }

    /** Prometheus is often plain HTTP inside a network, so only the host is checked. */
    public static String prometheus(String typed) {
        if (typed == null || typed.isBlank()) {
            return null;
        }
        try {
            String host = URI.create(typed.trim()).getHost();
            if (host != null) {
                reachable(host);
                return typed.trim().replaceAll("/+$", "");
            }
        } catch (IllegalArgumentException e) {
            // explained below
        }
        throw ApiException.badRequest("The Prometheus address is not a valid URL.");
    }

    private static boolean matches(String pattern, String host) {
        return pattern.startsWith("*.") ? host.toLowerCase().endsWith(pattern.substring(1).toLowerCase()) : pattern.equalsIgnoreCase(host);
    }

    public String token(String typed) {
        String token = typed == null ? "" : typed.replaceAll("\\s+", "");
        if (token.isEmpty()) {
            throw ApiException.badRequest("Paste the service account's token.");
        }
        if (token.length() > 16_000 || !token.matches("[A-Za-z0-9._~+/=-]+")) {
            throw ApiException.badRequest("That does not look like a token. Paste the decoded token, without quotes.");
        }
        TokenFacts facts = facts(token);
        if (facts.expiresAt != null && facts.expiresAt.isBefore(Instant.now())) {
            throw ApiException.badRequest("This token has already expired. Create a new one.");
        }
        return token;
    }

    public static TokenFacts facts(String token) {
        String[] parts = token.split("\\.");
        if (parts.length != 3) {
            return new TokenFacts(null, null);
        }
        try {
            Map<String, Object> claims = Json.readMap(new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8));
            String subject = K8s.text(claims, "sub").replaceFirst("^system:serviceaccount:", "").replace(':', '/');
            return new TokenFacts(subject.isEmpty() || subject.length() > 400 ? null : subject, claims.get("exp") instanceof Number n ? Instant.ofEpochSecond(n.longValue()) : null);
        } catch (RuntimeException notJson) {
            return new TokenFacts(null, null);
        }
    }

    /** Accepts PEM text or the base64 form found in kubeconfigs and secrets. Returns PEM with certificates only, or null for public authorities. */
    public String certificate(String typed) {
        if (typed == null || typed.isBlank()) {
            return null;
        }
        try {
            byte[] bytes = typed.contains("-----BEGIN") ? typed.trim().getBytes(StandardCharsets.UTF_8) : Base64.getDecoder().decode(typed.replaceAll("\\s+", ""));
            Collection<? extends Certificate> found = CertificateFactory.getInstance("X.509").generateCertificates(new ByteArrayInputStream(bytes));
            StringBuilder pem = new StringBuilder();
            for (Certificate c : found) {
                pem.append("-----BEGIN CERTIFICATE-----\n").append(Base64.getMimeEncoder(64, new byte[] {'\n'}).encodeToString(c.getEncoded())).append("\n-----END CERTIFICATE-----\n");
            }
            if (!pem.isEmpty()) {
                return pem.toString();
            }
        } catch (IllegalArgumentException | CertificateException e) {
            // explained below
        }
        throw ApiException.badRequest("The CA certificate cannot be read. Paste the PEM text, or the certificate-authority-data value of a kubeconfig.");
    }
}
