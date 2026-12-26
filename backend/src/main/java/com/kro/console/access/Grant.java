package com.kro.console.access;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.time.Instant;

/** who is user:id or group:name. */
public record Grant(String id, String who, String role, Scope scope, String by, Instant at, Instant expires) {
    @JsonIgnore
    public boolean active() {
        return expires == null || expires.isAfter(Instant.now());
    }

    boolean appliesTo(Person p) {
        return active() && (who.equals("user:" + p.id()) || who.startsWith("group:") && p.groups().contains(who.substring(6)));
    }
}
