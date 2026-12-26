package com.kro.console.sample;

import static com.kro.console.cluster.K8s.text;

import com.kro.console.alert.Alert;
import com.kro.console.alert.Alert.Step;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** Adds the story behind each sample alert: what happened before it, and what to do. */
final class SampleAlerts {
    private SampleAlerts() {}

    @SuppressWarnings("unchecked")
    static Alert from(Map<String, Object> a) {
        String rule = text(a, "rule");
        Instant since = Instant.parse(text(a, "since"));
        Story story = switch (rule) {
            case "KubePodCrashLooping" -> new Story("err", "Raise the memory limit on checkout-api back to 512Mi, or roll back release 4.18.0.", "Open checkout-api", List.of(
                    step(since, 2, "edit", "ind", "Release 4.18.0 applied", "release-pipeline lowered the memory limit from 512Mi to 256Mi"),
                    step(since, 1, "bad", "red", "First pod killed", "checkout-api went over its 256Mi limit")));
            case "HighErrorRate" -> new Story("err", "Fix checkout-api first. The gateway has no healthy pod to send requests to.", "Open the route", List.of(
                    step(since, 5, "edit", "ind", "Release 4.18.0 applied", "release-pipeline changed checkout-api"),
                    step(since, 3, "bad", "red", "checkout-api started crash looping", "No replica stayed ready")));
            case "KubeNodeNotReady" -> new Story("cpu", "Drain the node so its pods move, then restart it from the node pool.", "Open nodes", List.of(
                    step(since, 1, "node", "amb", "Last heartbeat from the node", "The kubelet stopped reporting")));
            case "CertManagerCertExpirySoon" -> new Story(null, "Check the certificate events for the reason, then retry the renewal.", "Open the certificate", List.of(
                    step(since, 720, "restart", "amb", "First renewal attempt failed", "cert-manager retried two more times")));
            case "KubePodImagePullBackOff" -> new Story(null, "Set the image to a tag that exists in the registry.", "Open image-resizer", List.of(
                    step(since, 2, "edit", "ind", "Image changed to 1.7.0-rc", "The tag is missing from the registry")));
            default -> new Story(null, "Plan the upgrade of this cluster to 1.34 or later.", "Open nodes", List.of());
        };
        boolean acknowledged = text(a, "state").equals("acknowledged");
        return new Alert(text(a, "id"), text(a, "sev"), text(a, "title"), text(a, "sum"), text(a, "c"), text(a, "ns"), rule, (List<String>) a.get("to"), text(a, "state"), since, null,
                acknowledged ? text(a, "by") : null, acknowledged ? since.plus(Duration.ofMinutes(20)) : null, story.metric, story.advice, story.action, story.steps);
    }

    private static Step step(Instant since, int minutesBefore, String icon, String tone, String title, String detail) {
        return new Step(since.minus(Duration.ofMinutes(minutesBefore)), icon, tone, title, detail);
    }

    private record Story(String metric, String advice, String action, List<Step> steps) {}
}
