package com.kro.console.api;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.optimize.Analyzer;
import com.kro.console.optimize.Optimizer;
import com.kro.console.optimize.Policy;
import com.kro.console.optimize.PolicyStore;
import com.kro.console.optimize.Prices;
import com.kro.console.optimize.Run;
import com.kro.console.optimize.UsageStore;
import com.kro.console.optimize.Workload;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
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

/** Costs, recommendations, policies and the changes they made. Everybody sees only what their grants cover. */
@RestController
@RequestMapping("/api/optimize")
class OptimizeController {
    private static final int ROWS = 500;
    private static final Duration PAST = Duration.ofDays(90);
    private static final List<String> KINDS = List.of("Deployment", "StatefulSet", "DaemonSet");
    private static final double WORKWEEK = 1 - 60 / 168d; // what twelve hours on five days leave over
    private final Analyzer analyzer;
    private final Optimizer optimizer;
    private final PolicyStore store;
    private final UsageStore usage;
    private final SettingsStore settings;
    private final ClusterRegistry registry;
    private final ClusterStore clusters;
    private final AccessPolicy policy;
    private final Guard guard;
    private final AuditLog audit;
    private final TransactionTemplate transaction;
    private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();

    OptimizeController(Analyzer analyzer, Optimizer optimizer, PolicyStore store, UsageStore usage, SettingsStore settings, ClusterRegistry registry, ClusterStore clusters, AccessPolicy policy, Guard guard, AuditLog audit, PlatformTransactionManager transactions) {
        this.transaction = new TransactionTemplate(transactions);
        this.analyzer = analyzer;
        this.optimizer = optimizer;
        this.store = store;
        this.usage = usage;
        this.settings = settings;
        this.registry = registry;
        this.clusters = clusters;
        this.policy = policy;
        this.guard = guard;
        this.audit = audit;
    }

    /**
     * Monthly costs of one cluster. bill, reserved, used and the pools are left out for people who may not see its nodes.
     * nodesSaved is what fewer nodes would save, freed what smaller requests free, asleep what sleep schedules save now,
     * couldSleep what a schedule for working hours would save on a cluster that is not production.
     */
    record ClusterCost(String id, String problem, Double bill, Double reserved, Double used, double storage, List<Analyzer.Pool> pools, double nodesSaved, double freed, double asleep, double couldSleep, int workloads, int hours) {}

    record NamespaceCost(String cluster, String ns, int workloads, double cost, double wasted) {}

    /** waiting says why an automatic policy has not acted yet. */
    record Row(Workload workload, String waiting) {}

    record Budget(String subscription, String name, double forecast, int budget) {}

    record Overview(List<ClusterCost> clusters, List<Row> rows, int more, List<NamespaceCost> namespaces, List<Analyzer.Unused> unused, List<UsageStore.Day> days, List<Budget> budgets, double saved) {}

    private record Part(ClusterStore.Cluster cluster, ClusterCost cost, List<Row> rows, List<NamespaceCost> namespaces, List<Analyzer.Unused> unused) {}

    @GetMapping
    Overview overview(Actor a, @RequestParam(defaultValue = "") String cluster) {
        if (!cluster.isEmpty()) {
            guard.cluster(a, cluster);
        }
        List<Policy> policies = store.policies();
        List<Run> runs = visible(a, store.runs(PAST, 5000));
        List<Part> parts = registry.clusters().stream().filter(c -> policy.sees(a.person(), c) && (cluster.isEmpty() || c.id().equals(cluster)))
                .map(c -> CompletableFuture.supplyAsync(() -> part(a, c, policies, runs), workers).completeOnTimeout(null, 15, TimeUnit.SECONDS).exceptionally(e -> null).thenApply(p -> p != null ? p : silent(c))).toList()
                .stream().map(CompletableFuture::join).toList();
        List<Row> rows = parts.stream().flatMap(p -> p.rows.stream()).sorted(Comparator.comparing((Row r) -> r.workload.advice() == null).thenComparing(r -> -Math.abs(r.workload.saving())).thenComparing(r -> -r.workload.cost())).toList();
        List<String> wholeBill = parts.stream().filter(p -> p.cost.bill != null).map(p -> p.cluster.id()).toList();
        audit.appendRead(AuditEvent.by(a).read("Viewed costs").on(cluster, "", "", "").build());
        return new Overview(parts.stream().map(Part::cost).toList(), rows.stream().limit(ROWS).toList(), Math.max(0, rows.size() - ROWS), parts.stream().flatMap(p -> p.namespaces.stream()).sorted(Comparator.comparingDouble(n -> -n.cost)).toList(),
                parts.stream().flatMap(p -> p.unused.stream()).sorted(Comparator.comparingDouble(u -> -u.cost())).limit(ROWS).toList(), usage.days(30).stream().filter(d -> wholeBill.contains(d.cluster())).toList(),
                budgets(parts), Optimizer.saved(runs.stream().filter(r -> cluster.isEmpty() || r.cluster().equals(cluster)).toList()));
    }

    private static Part silent(ClusterStore.Cluster c) {
        return new Part(c, new ClusterCost(c.id(), "This cluster does not answer right now.", null, null, null, 0, List.of(), 0, 0, 0, 0, 0, 0), List.of(), List.of(), List.of());
    }

    private Part part(Actor a, ClusterStore.Cluster c, List<Policy> policies, List<Run> runs) {
        Analyzer.Analysis x = analyzer.of(c.id());
        ClusterGateway g = registry.gateway(c.id());
        List<Workload> mine = x.workloads().stream().filter(w -> policy.can(a.person(), "view", "workloads", target(c, w.ns(), w.kind(), w.name()))).toList();
        boolean all = g.kind("nodes").filter(k -> policy.seesAll(a.person(), c, k)).isPresent();
        Map<String, Policy> byId = new HashMap<>();
        policies.forEach(p -> byId.put(p.id(), p));
        List<Row> rows = mine.stream().map(w -> {
            Policy p = w.policy() == null ? null : byId.get(w.policy());
            return new Row(w, p != null && p.rules().automatic() && w.advice() != null ? optimizer.waiting(w, p.rules(), runs) : null);
        }).toList();
        Map<String, NamespaceCost> namespaces = new HashMap<>();
        double asleep = 0;
        double couldSleep = 0;
        for (Workload w : mine) {
            namespaces.merge(w.ns(), new NamespaceCost(c.id(), w.ns(), 1, w.asleep() ? 0 : w.cost(), w.wasted()), (o, n) -> new NamespaceCost(o.cluster, o.ns, o.workloads + 1, o.cost + n.cost, o.wasted + n.wasted));
            Policy p = w.policy() == null ? null : byId.get(w.policy());
            boolean sleeps = p != null && p.rules().automatic() && p.rules().sleep() != null;
            if (!w.scalable() || w.blocked() != null) {
                continue;
            }
            if (sleeps) {
                asleep += w.cost() * (1 - p.rules().sleep().share());
            } else if (!c.environment().equals("prod") && !w.mode().equals(Policy.OFF)) {
                couldSleep += w.cost() * WORKWEEK;
            }
        }
        double nodesSaved = all ? x.pools().stream().mapToDouble(p -> (p.nodes() - p.enoughAfter()) * p.nodeCost()).sum() : 0;
        double freed = mine.stream().filter(w -> Run.REQUESTS.equals(w.advice())).mapToDouble(Workload::saving).sum();
        ClusterCost cost = new ClusterCost(c.id(), null, all ? x.nodes() : null, all ? x.reserved() : null, all ? x.used() : null, all ? x.storage() : 0, all ? x.pools() : List.of(), nodesSaved, freed, asleep, couldSleep, mine.size(),
                x.workloads().stream().mapToInt(Workload::hours).max().orElse(0));
        List<Analyzer.Unused> unused = x.unused().stream().filter(u -> {
            ResourceKind k = g.builtIn(u.key());
            return policy.can(a.person(), "view", k.permissionGroup(), target(c, u.ns(), u.kind(), u.name()));
        }).toList();
        return new Part(c, cost, rows, List.copyOf(namespaces.values()), unused);
    }

    private static Target target(ClusterStore.Cluster c, String ns, String kind, String name) {
        return new Target(c.subscription(), c.id(), ns, kind, name, "");
    }

    /** Only when every cluster of the subscription is known, because half a sum would look like good news. */
    private List<Budget> budgets(List<Part> parts) {
        List<Budget> out = new ArrayList<>();
        for (ClusterStore.Subscription s : clusters.subscriptions()) {
            List<String> all = registry.clusters().stream().filter(c -> c.subscription().equals(s.id())).map(ClusterStore.Cluster::id).toList();
            List<Part> known = parts.stream().filter(p -> all.contains(p.cluster.id()) && p.cost.bill != null).toList();
            if (s.budget() != null && s.budget() > 0 && !all.isEmpty() && known.size() == all.size()) {
                out.add(new Budget(s.id(), s.name(), known.stream().mapToDouble(p -> p.cost.bill + p.cost.storage).sum(), s.budget()));
            }
        }
        return out;
    }

    // ---- changes ----

    private List<Run> visible(Actor a, List<Run> runs) {
        Map<String, ClusterStore.Cluster> known = new HashMap<>();
        registry.clusters().forEach(c -> known.put(c.id(), c));
        return runs.stream().filter(r -> known.containsKey(r.cluster()) && policy.can(a.person(), "view", "workloads", target(known.get(r.cluster()), r.ns(), r.kind(), r.name()))).toList();
    }

    @GetMapping("/changes")
    List<Run> changes(Actor a) {
        return visible(a, store.runs(PAST, 1000)).stream().limit(300).toList();
    }

    record Item(@NotBlank String cluster, @NotBlank String key, @NotBlank String ns, @NotBlank String name) {}

    record Selection(@NotEmpty @Size(max = 100) List<@Valid @NotNull Item> items) {}

    record Outcome(int done, List<String> failed) {}

    /** Applies recommendations one after the other. One that fails does not stop the others. */
    @PostMapping("/apply")
    Outcome apply(Actor a, @Valid @RequestBody Selection body) {
        int done = 0;
        List<String> failed = new ArrayList<>();
        for (Item i : body.items) {
            try {
                guard.cluster(a, i.cluster);
                optimizer.apply(a, i.cluster, i.key, i.ns, i.name);
                done++;
            } catch (RuntimeException e) {
                failed.add(i.name + ": " + e.getMessage());
            }
        }
        return new Outcome(done, failed);
    }

    @PostMapping("/changes/{id}/undo")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void undo(Actor a, @PathVariable String id) {
        optimizer.undo(a, visible(a, store.run(id).stream().toList()).stream().findFirst().orElseThrow(() -> ApiException.notFound("There is no such change.")));
    }

    // ---- policies ----

    /** active is false when the owner lost the right to do what the policy does. */
    record PolicyRow(Policy policy, boolean mayChange, boolean active) {}

    @GetMapping("/policies")
    List<PolicyRow> policies(Actor a) {
        Map<String, ClusterStore.Cluster> known = new HashMap<>();
        registry.clusters().stream().filter(c -> policy.sees(a.person(), c)).forEach(c -> known.put(c.id(), c));
        return store.policies().stream().filter(p -> known.containsKey(p.cluster()) && policy.seesNamespace(a.person(), known.get(p.cluster()), p.ns()))
                .map(p -> new PolicyRow(p, manages(a, p), !p.rules().automatic() || optimizer.ownerMay(p))).toList();
    }

    private boolean manages(Actor a, Policy p) {
        Target t = p.target(registry.cluster(p.cluster()).subscription());
        return policy.can(a.person(), "edit", "workloads", t) && policy.can(a.person(), "scale", "workloads", t);
    }

    record PolicyBody(@NotBlank String cluster, String ns, String kind, String name, @NotNull Policy.Rules rules) {}

    @PostMapping("/policies")
    @ResponseStatus(HttpStatus.CREATED)
    Policy add(Actor a, @Valid @RequestBody PolicyBody body) {
        guard.cluster(a, body.cluster);
        Policy p = new Policy(UUID.randomUUID().toString(), body.cluster, text(body.ns), text(body.kind), text(body.name), checked(body.rules), a.person().id(), a.person().name(), Instant.now());
        if (!p.name().isEmpty() && (p.ns().isEmpty() || !KINDS.contains(p.kind())) || p.name().isEmpty() != p.kind().isEmpty() || p.ns().length() > 253 || p.name().length() > 253) {
            throw ApiException.badRequest("Choose a cluster, a namespace, or one deployment, stateful set or daemon set.");
        }
        allowed(a, p, "add an optimization policy");
        try {
            store.add(p);
        } catch (DuplicateKeyException e) {
            throw ApiException.conflict("There is already a policy for exactly this. Edit that one.");
        }
        changed(a, p, "Added an optimization policy", "", yaml(p));
        return p;
    }

    @PutMapping("/policies/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void change(Actor a, @PathVariable String id, @Valid @RequestBody PolicyBody body) {
        Policy old = found(a, id);
        allowed(a, old, "change an optimization policy");
        Policy p = new Policy(id, old.cluster(), old.ns(), old.kind(), old.name(), checked(body.rules), a.person().id(), a.person().name(), Instant.now());
        store.change(p);
        changed(a, p, "Changed an optimization policy", yaml(old), yaml(p));
    }

    @DeleteMapping("/policies/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(Actor a, @PathVariable String id) {
        Policy old = found(a, id);
        allowed(a, old, "remove an optimization policy");
        store.remove(id);
        changed(a, old, "Removed an optimization policy", yaml(old), "");
    }

    private Policy found(Actor a, String id) {
        return store.policy(id).filter(p -> policy.seesNamespace(a.person(), registry.cluster(p.cluster()), p.ns())).orElseThrow(() -> ApiException.notFound("There is no such policy."));
    }

    private static String text(String s) {
        return s == null ? "" : s.trim();
    }

    private void allowed(Actor a, Policy p, String attempt) {
        if (!manages(a, p)) {
            audit.append(event(a, p).change("Tried to " + attempt).denied().note("A policy needs edit and scale on everything it covers.").build());
            throw ApiException.forbidden("A policy needs edit and scale on everything it covers. Your grants do not include that for " + p.describe() + ".");
        }
    }

    private static AuditEvent.Builder event(Actor a, Policy p) {
        return AuditEvent.by(a).on(p.cluster(), p.ns(), p.kind(), p.name());
    }

    private void changed(Actor a, Policy p, String text, String before, String after) {
        audit.append(event(a, p).change(text).note(p.describe()).diff(before, after).build());
        analyzer.forget();
    }

    private static String yaml(Policy p) {
        return Json.yaml(Json.readMap(Json.write(p.rules())));
    }

    private static Policy.Rules checked(Policy.Rules r) {
        if (!List.of(Policy.OFF, Policy.RECOMMEND, Policy.AUTOMATIC).contains(Objects.requireNonNullElse(r.mode(), ""))) {
            throw ApiException.badRequest("Choose off, recommend or automatic.");
        }
        if (outside(r.cpuHeadroom(), 0, 300) || outside(r.memoryHeadroom(), 5, 300)) {
            throw ApiException.badRequest("CPU headroom must be from 0 to 300 percent, memory headroom from 5 to 300.");
        }
        if (outside(r.maxStep(), 5, 90) || outside(r.cooldownHours(), 1, 720)) {
            throw ApiException.badRequest("A step must be from 5 to 90 percent, and the pause from 1 to 720 hours.");
        }
        for (var s : new com.kro.console.optimize.Schedule[] {r.sleep(), r.window()}) {
            if (s != null && s.problem() != null) {
                throw ApiException.badRequest(s.problem());
            }
        }
        return r;
    }

    private static boolean outside(int n, int least, int most) {
        return n < least || n > most;
    }

    // ---- prices ----

    /** hourly is what one node of the pool costs now. priced says where that comes from: pool, type or size. */
    record PoolPrice(String cluster, String name, String type, boolean spot, int nodes, double hourly, String priced) {}

    record PriceView(Prices prices, List<PoolPrice> pools, List<String> silent) {}

    @GetMapping("/prices")
    PriceView prices(Actor a) {
        guard.platform(a, "settings", Target.PLATFORM, "see the prices");
        List<String> silent = java.util.Collections.synchronizedList(new ArrayList<>());
        List<PoolPrice> pools = registry.clusters().stream().filter(c -> policy.sees(a.person(), c)).map(c -> CompletableFuture.supplyAsync(() -> analyzer.of(c.id()).pools().stream()
                .map(p -> new PoolPrice(c.id(), p.name(), p.type(), p.spot(), p.nodes(), p.nodeCost() / Prices.HOURS, p.priced())).toList(), workers).completeOnTimeout(null, 15, TimeUnit.SECONDS).exceptionally(e -> null).thenApply(p -> {
                    if (p == null) {
                        silent.add(c.id());
                    }
                    return p == null ? List.<PoolPrice>of() : p;
                })).toList().stream().flatMap(f -> f.join().stream()).toList();
        return new PriceView(settings.prices(), pools, silent);
    }

    @PutMapping("/prices")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void prices(Actor a, @RequestBody Prices body) {
        guard.platform(a, "settings", Target.PLATFORM, "change prices");
        List<Double> all = new ArrayList<>(List.of(body.cpu(), body.memory(), body.gpu(), body.storage(), body.balancer()));
        for (Map<String, Double> m : List.of(body.nodes(), body.pools())) {
            all.addAll(m.values());
            if (m.size() > 2000 || m.keySet().stream().anyMatch(k -> k.length() > 500)) {
                throw ApiException.badRequest("There are too many prices.");
            }
        }
        if (all.stream().anyMatch(p -> p == null || !(p >= 0 && p <= 1e9))) {
            throw ApiException.badRequest("Prices must be numbers from 0 to 1,000,000,000.");
        }
        if (!(body.discount() >= 0 && body.discount() <= 100 && body.spotDiscount() >= 0 && body.spotDiscount() <= 100)) {
            throw ApiException.badRequest("Discounts must be from 0 to 100 percent.");
        }
        Prices old = settings.prices();
        if (!body.currency().equals(old.currency())) {
            throw ApiException.conflict("The currency changed in the meantime. Reload the page and enter the prices in " + old.currency() + ".");
        }
        settings.save(SettingsStore.PRICES, body, a.person().name());
        changed(a, "Changed prices", old, body);
    }

    record CurrencyBody(@NotBlank String currency, @NotNull Double rate, boolean budgets) {}

    /** rate is what one unit of the old currency is worth in the new one. Prices and recorded amounts are converted with it. */
    @PutMapping("/currency")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void currency(Actor a, @Valid @RequestBody CurrencyBody body) {
        guard.platform(a, "settings", Target.PLATFORM, "change the currency");
        Prices old = settings.prices();
        if (java.util.Currency.getAvailableCurrencies().stream().noneMatch(c -> c.getCurrencyCode().equals(body.currency))) {
            throw ApiException.badRequest("Choose a currency by its three letters, such as INR.");
        }
        if (!(body.rate > 0 && body.rate <= 1_000_000)) {
            throw ApiException.badRequest("Enter an exchange rate above 0.");
        }
        if (body.currency.equals(old.currency())) {
            throw ApiException.conflict("Amounts are already in " + old.currency() + ".");
        }
        Prices next = old.in(body.currency, body.rate);
        transaction.executeWithoutResult(t -> {
            usage.convert(body.rate, body.budgets);
            settings.save(SettingsStore.PRICES, next, a.person().name());
        });
        changed(a, "Changed the currency from " + old.currency() + " to " + next.currency(), old, next);
    }

    private void changed(Actor a, String text, Prices old, Prices next) {
        analyzer.forget();
        audit.append(AuditEvent.by(a).access(text).diff(Json.yaml(Json.readMap(Json.write(old))), Json.yaml(Json.readMap(Json.write(next)))).build());
    }
}
