package com.kro.console.request;

import com.kro.console.access.Scope;
import java.time.Instant;

/** Somebody asks for a role. state is waiting, approved, denied or withdrawn. wanted is what they tried to do. */
public record AccessRequest(String id, String person, String personName, String role, Scope scope, Integer hours, String wanted, String reason, String state, Instant at,
                            String decidedBy, Instant decidedAt, String answer) {
    public static final String WAITING = "waiting";
    public static final String APPROVED = "approved";
    public static final String DENIED = "denied";
    public static final String WITHDRAWN = "withdrawn";
}
