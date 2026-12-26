package com.kro.console.support;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("kro")
public record KroProperties(
        @DefaultValue("false") boolean production,
        @DefaultValue Sample sample,
        @DefaultValue Kubernetes kubernetes,
        @DefaultValue Auth auth,
        @DefaultValue Encryption encryption,
        @DefaultValue Prometheus prometheus,
        @DefaultValue List<String> webhookHosts) {

    public record Sample(@DefaultValue("false") boolean enabled, @DefaultValue("") String password) {}

    public record Kubernetes(@DefaultValue("") String kubeconfig, @DefaultValue List<String> allowedServers) {}

    public record Encryption(@DefaultValue("") String key, @DefaultValue List<String> oldKeys) {
        @Override
        public String toString() {
            return "Encryption";
        }
    }

    public record Auth(@DefaultValue List<String> admins, @DefaultValue GitHub github, @DefaultValue Client entra,
                       @DefaultValue Bootstrap bootstrap, @DefaultValue("12h") Duration sessionMax) {}

    public record Client(@DefaultValue("") String tenantId, @DefaultValue("") String clientId,
                         @DefaultValue("") String clientSecret) {
        public boolean configured() {
            return !clientId.isBlank() && !clientSecret.isBlank();
        }
    }

    /** Used until somebody saves GitHub settings in the console. url points to a GitHub Enterprise Server. */
    public record GitHub(@DefaultValue("") String clientId, @DefaultValue("") String clientSecret, @DefaultValue List<String> organizations,
                         @DefaultValue("viewer") String defaultRole, @DefaultValue("https://github.com") String url) {
        public boolean configured() {
            return !clientId.isBlank() && !clientSecret.isBlank();
        }

        @Override
        public String toString() {
            return "GitHub";
        }
    }

    public record Bootstrap(@DefaultValue("") String email, @DefaultValue("") String password) {}

    public record Prometheus(@DefaultValue Map<String, String> queries) {}
}
