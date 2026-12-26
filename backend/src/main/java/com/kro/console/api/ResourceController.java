package com.kro.console.api;

import com.kro.console.access.Actor;
import com.kro.console.cluster.ResourceService;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Any kind the cluster serves, custom resources included. ns is "-" for objects without a namespace. */
@RestController
@RequestMapping("/api/clusters/{cluster}/resources/{key}")
class ResourceController {
    private final ResourceService resources;

    ResourceController(ResourceService resources) {
        this.resources = resources;
    }

    record Message(String message) {}

    private static String namespace(String ns) {
        return ns.equals("-") ? "" : ns;
    }

    @GetMapping
    List<Map<String, Object>> list(Actor a, @PathVariable String cluster, @PathVariable String key) {
        return resources.list(a, cluster, key);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> create(Actor a, @PathVariable String cluster, @PathVariable String key, @RequestBody Map<String, Object> body, @RequestParam(defaultValue = "false") boolean dryRun) {
        return resources.create(a, cluster, key, body, dryRun);
    }

    @GetMapping("/{ns}/{name}")
    Map<String, Object> get(Actor a, @PathVariable String cluster, @PathVariable String key, @PathVariable String ns, @PathVariable String name) {
        return resources.get(a, cluster, key, namespace(ns), name);
    }

    @PutMapping("/{ns}/{name}")
    Map<String, Object> replace(Actor a, @PathVariable String cluster, @PathVariable String key, @PathVariable String ns, @PathVariable String name, @RequestBody Map<String, Object> body,
                                @RequestParam(defaultValue = "false") boolean dryRun) {
        return resources.replace(a, cluster, key, namespace(ns), name, body, dryRun);
    }

    @DeleteMapping("/{ns}/{name}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(Actor a, @PathVariable String cluster, @PathVariable String key, @PathVariable String ns, @PathVariable String name) {
        resources.delete(a, cluster, key, namespace(ns), name);
    }

    @PostMapping("/{ns}/{name}/actions/{action}")
    Message act(Actor a, @PathVariable String cluster, @PathVariable String key, @PathVariable String ns, @PathVariable String name, @PathVariable String action,
                @RequestBody(required = false) Map<String, Object> options) {
        return new Message(resources.act(a, cluster, key, namespace(ns), name, action, options == null ? Map.of() : options));
    }

    record Reveal(String field) {}

    record Value(String value) {}

    /** A POST, so a secret value never sits in a cache or a history entry. */
    @PostMapping("/{ns}/{name}/reveal")
    Value reveal(Actor a, @PathVariable String cluster, @PathVariable String key, @PathVariable String ns, @PathVariable String name, @RequestBody Reveal body) {
        if (!key.equals("secrets")) {
            throw com.kro.console.support.ApiException.badRequest("Only secrets have hidden values.");
        }
        return new Value(resources.reveal(a, cluster, ns, name, body.field));
    }
}
