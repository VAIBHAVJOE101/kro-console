package com.kro.console.audit;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;
import com.kro.console.access.Actor;
import com.kro.console.access.Person;
import java.time.Instant;

/** One thing somebody did or tried to do. type is change, read, session, auth or access. */
@JsonInclude(JsonInclude.Include.NON_NULL)
@JsonPropertyOrder({"at", "who", "userId", "mail", "via", "ip", "client", "actor", "action", "type", "result", "cluster", "namespace", "kind", "name", "request", "note", "before", "after"})
public record AuditEvent(Instant at, String who, String userId, String mail, String via, String ip, String client, String actor, String action, String type,
                         String result, String cluster, String namespace, String kind, String name, String request, String note, String before, String after) {
    public static final String SUCCESS = "Success";
    public static final String DENIED = "Denied";

    public static Builder by(Actor a) {
        Builder b = new Builder(a.person(), a.ip(), a.client());
        b.actor = a.viewingAs() ? a.real().name() : null;
        return b;
    }

    @JsonIgnore
    public boolean denied() {
        return DENIED.equals(result);
    }

    public static final class Builder {
        private final Person person;
        private final String ip;
        private final String client;
        private String actor;
        private Instant at;
        private String action;
        private String type;
        private String result = SUCCESS;
        private String cluster;
        private String namespace;
        private String kind;
        private String name;
        private String request;
        private String note;
        private String before;
        private String after;

        public Builder(Person person, String ip, String client) {
            this.person = person;
            this.ip = ip;
            this.client = client;
        }

        public Builder change(String text) {
            return did("change", text);
        }

        public Builder read(String text) {
            return did("read", text);
        }

        public Builder session(String text) {
            return did("session", text);
        }

        public Builder access(String text) {
            return did("access", text);
        }

        public Builder auth(String text) {
            return did("auth", text);
        }

        public Builder did(String newType, String text) {
            type = newType;
            action = text;
            return this;
        }

        public Builder denied() {
            result = DENIED;
            return this;
        }

        public Builder at(Instant moment) {
            at = moment;
            return this;
        }

        public Builder on(String clusterId, String ns, String objectKind, String objectName) {
            cluster = blank(clusterId);
            namespace = blank(ns);
            kind = blank(objectKind);
            name = blank(objectName);
            return this;
        }

        public Builder request(String text) {
            request = blank(text);
            return this;
        }

        public Builder note(String text) {
            note = blank(text);
            return this;
        }

        public Builder diff(String oldText, String newText) {
            before = oldText;
            after = newText;
            return this;
        }

        private static String blank(String s) {
            return s == null || s.isBlank() ? null : s;
        }

        public AuditEvent build() {
            Instant moment = (at == null ? Instant.now() : at).truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
            return new AuditEvent(moment, person.name(), person.id(), person.mail(), person.via(), ip, client, actor, action, type, result, cluster, namespace, kind, name, request, note, before, after);
        }
    }
}
