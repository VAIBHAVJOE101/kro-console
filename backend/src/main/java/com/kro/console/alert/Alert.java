package com.kro.console.alert;

import java.time.Instant;
import java.util.List;

/** state is firing, acknowledged, silenced or resolved. target is where the person should look: kind key, namespace, name. */
public record Alert(String id, String severity, String title, String summary, String cluster, String namespace, String rule,
                    List<String> target, String state, Instant since, Instant endedAt, String changedBy, Instant changedAt,
                    String metric, String advice, String action, List<Step> timeline) {

    public record Step(Instant at, String icon, String tone, String title, String detail) {}

    public boolean open() {
        return !"resolved".equals(state);
    }

    public Alert withState(String newState, String by, Instant at) {
        return new Alert(id, severity, title, summary, cluster, namespace, rule, target, newState, since, endedAt, by, at, metric, advice, action, timeline);
    }

    public Alert resolved(Instant at) {
        return new Alert(id, severity, title, summary, cluster, namespace, rule, target, "resolved", since, at, changedBy, changedAt, metric, advice, action, timeline);
    }
}
