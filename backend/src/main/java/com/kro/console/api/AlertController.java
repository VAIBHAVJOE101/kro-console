package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.alert.Alert;
import com.kro.console.alert.AlertService;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/alerts")
class AlertController {
    private final AlertService alerts;

    AlertController(AlertService alerts) {
        this.alerts = alerts;
    }

    @GetMapping
    List<AlertService.View> list(Actor a) {
        return alerts.visible(a.person());
    }

    record Which(String id) {}

    @PostMapping("/{cluster}/acknowledge")
    Alert acknowledge(Actor a, @PathVariable String cluster, @RequestBody Which which) {
        return alerts.change(a, cluster, which.id, false);
    }

    @PostMapping("/{cluster}/silence")
    Alert silence(Actor a, @PathVariable String cluster, @RequestBody Which which) {
        return alerts.change(a, cluster, which.id, true);
    }
}
