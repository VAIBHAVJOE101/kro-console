# KRO Console

A web console for many Kubernetes clusters: browse and change any resource, read logs, open shells, watch metrics and alerts, control who may do what, and see who did it.

| Folder | What it is |
| --- | --- |
| [`frontend/`](frontend/README.md) | React app (JavaScript, Vite) |
| [`backend/`](backend/README.md) | Spring Boot API (Java 21, Gradle with the Groovy DSL) |
| [`PROTOTYPE.md`](PROTOTYPE.md) | The design prototype: `index.html`, `css/`, `js/`, `screens/` |

## Run it

You need Java 21 or newer and Node 22.12 or newer. You do not need a cluster: the console starts with invented sample data. You do not need to install a database either: on your own computer the backend uses H2, kept in `backend/data`.

Commands are for PowerShell. On macOS and Linux use `./gradlew` instead of `.\gradlew`.

**While developing**, use two terminals:

```powershell
cd backend
.\gradlew bootRun
```

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 and pick one of the sample people. Changes to the frontend appear at once.

What you change is still there after a restart. Stop the backend and delete `backend/data` to start fresh. To use PostgreSQL instead, see the [backend README](backend/README.md).

**With Docker**, copy `.env.example` to `.env`, fill it in, then:

```powershell
docker compose up -d --build
```

This runs the console in production mode with PostgreSQL on http://localhost:8080. Sign in with the administrator from `.env`.

**In production**, follow [Going to production](#going-to-production).

## Where the data comes from

The browser never talks to a cluster. It asks the backend, and the backend asks the cluster.

```
Browser (React)  --- /api, every few seconds --->  Backend (Spring Boot)
                 <-- logs: server-sent events --      |-- Kubernetes API server: resources, events, logs, exec
                 <-> shell: WebSocket ---------->      |-- metrics-server: CPU and memory right now
                                                       |-- Prometheus: charts over time, firing alerts
                                                       '-- Database: people, roles, grants, sessions, audit log. PostgreSQL, or H2 on your own computer
```

For each request the backend checks the person's grants, calls the cluster, hides secret values, and writes the audit log.

| On screen | Source |
| --- | --- |
| Pods, deployments, custom resources and all other objects | Kubernetes API. Kinds are discovered from the cluster, so new CRDs appear by themselves |
| Create, edit, scale, restart, roll back, delete | Kubernetes API. Edits are tried as a server-side dry run first |
| Logs and shell | Kubernetes API, streamed live |
| Current CPU and memory | metrics-server in the cluster |
| Charts over time, request and error rates | Prometheus, if you give its address |
| Alerts | Worked out from the objects (crash loops, nodes not ready and so on), plus Prometheus alerts |
| Access and audit log | The console's own database: PostgreSQL, or H2 on your own computer |

### Connect a real cluster

The console connects with the address of the cluster's API server and the token of a service account.

1. Create the service account in your cluster. [`full.yaml`](deploy/cluster-access/full.yaml) lets the console manage everything; [`read-only.yaml`](deploy/cluster-access/read-only.yaml) only lets it look, without secrets or shells.

   ```powershell
   kubectl apply -f deploy/cluster-access/full.yaml
   ```

2. Get the three values. The token:

   ```powershell
   kubectl -n kro-system describe secret kro-console-token
   ```

   The API server address:

   ```powershell
   kubectl config view --minify -o "jsonpath={.clusters[0].cluster.server}"
   ```

   The CA certificate:

   ```powershell
   kubectl config view --minify --raw -o "jsonpath={.clusters[0].cluster.certificate-authority-data}"
   ```

3. In the console, go to Subscriptions, **Onboard clusters**, **API server and token**. Paste the values and test the connection. The console shows what the account may do before anything is saved.

The token is encrypted before it is stored and is never shown again. To change it, choose **Replace token** in the cluster's menu. The new one is tested first. Tokens with an end date raise an alert two weeks ahead. Try a non-production cluster first.

### Add a subscription

A subscription groups clusters for access and budget. It exists only in this console and is not read from Azure.

Go to **Subscriptions**, **Add subscription**. Its menu has Edit, Remove and **Onboard clusters here**. You need the "Onboard clusters" permission. A subscription can be removed once its clusters are disconnected.

### Settings page

Platform admins see **Settings** in the sidebar. Changes work at once, without a restart, and secrets are stored encrypted.

**GitHub sign-in for your organization**

1. In GitHub, open your organization's settings, Developer settings, OAuth apps, **New OAuth app**.
2. Copy the homepage and callback addresses from Settings, Sign-in into it. They follow the address you have open, so do this from the address people will use.
3. Enter the client ID, a client secret, the organization name and the default role, switch it on and save.
4. If your organization restricts OAuth apps, an owner has to approve this one. Until then GitHub hides who is a member, and everybody is refused.

Active members get the default role. Anyone else is refused, no account is created, and the attempt is in the audit log. Membership is checked at every sign-in, so somebody who leaves the organization keeps a running session until it ends, after 12 hours at most.

**Teams and email**

In Teams, open the channel's menu, choose **Workflows**, pick the template that posts to a channel when a webhook request is received, and paste its address under Settings, Notifications. The older "Incoming Webhook" connectors no longer work. For email, enter your mail server. **Send a test** checks each one. Choose there which events go where.

**Access requests**

Somebody who presses a button they may not use can choose **Request access**. Administrators hear about it through Teams, email and the console, and approve or deny it under Access, Requests. An approval creates a grant, which ends by itself if a time was chosen. Settings, Access requests decides who may ask: everyone, or only certain teams and people.

**How the console works**

These tabs replace settings that used to be fixed in the backend.

| Tab | What you can change |
| --- | --- |
| Schedules | How often the console measures, applies policies, looks for alerts, checks budgets and cleans up. An interval such as `5m`, or a cron line such as `0 2 * * 1-5`. Each job shows its last and next run and has **Run now** |
| Metrics | The gateway you use, and every Prometheus query, with **Try** |
| System | Streaming or polling, which hosts may be contacted, how careful automatic changes are, how long records are kept |
| Sign-in | GitHub, Microsoft, session length, lockout |

The database, the encryption key, the ports and the first administrators stay in the environment, because the backend needs them before it can read this page.

### Where metrics come from

| What you see | Source |
| --- | --- |
| Current CPU and memory | metrics-server |
| Charts over time | The Prometheus address of the cluster |
| Requests, errors and p95 of a whole cluster | Prometheus metrics of the gateway: ingress-nginx, Istio or Traefik |
| Requests of one application | The first of these with data: your own query, Istio, Spring Boot, OpenTelemetry or an eBPF agent such as Beyla |
| Kafka messages per second and messages waiting | The application's own Kafka client metrics, or kafka-exporter for waiting messages |
| Network in and out of one application | The kubelet's container metrics |

Open a deployment and choose **Traffic**. It says how work reaches the application (a route, its own load balancer, a service inside the cluster, or a Kafka topic), draws only what is measured, and explains how to get the rest, with YAML to copy. A Kafka consumer is recognized by its KEDA scaler or its environment variables. If the consumer group is not found, add the annotation `kro.dev/kafka-group` to the deployment.

Metric names differ between versions. If a chart stays empty, compare the query under Settings, Metrics with what your Prometheus has.

The **service map** is not measured. It is read from routes, services, selectors and Kafka settings, so it shows how work reaches an application but not which application calls which. Those are listed behind it as "same namespace".

### Optimize costs

**Optimize** in the sidebar has four tabs.

| Tab | What it shows |
| --- | --- |
| Savings | Node pools that could be smaller, clusters that could sleep, recommendations for each workload, and disks and load balancers that nothing uses |
| Costs | Cost of the last 30 days, forecast against each subscription's budget, cost by cluster and namespace, and the prices |
| Policies | What may change where |
| Changes | Every change by a person or a policy, with Undo |

**Policies** apply to a cluster, a namespace, or one deployment, stateful set or daemon set. The closest one wins and replaces the wider ones completely. Create them under Policies, or from the menu of a namespace or workload. Without a policy you get recommendations, and nothing changes by itself.

| Mode | Effect |
| --- | --- |
| Off | No recommendations and no changes |
| Recommend | Shows better CPU and memory requests. A person applies them |
| Automatic | Applies them, and can also scale unused deployments to zero and put workloads to sleep outside working hours |

Automatic changes are careful by design:

- They need 72 hours of measurements. Recommendations need 24. These and the other times below are under Settings, System.
- A size goes down by at most the step you choose (50% to start with), at most doubles, and then rests for the pause you choose (24 hours to start with). You can allow changes only at certain times.
- At most five workloads per cluster are being changed at once. Each resize is watched for 15 minutes. If pods stop being ready or run out of memory, the old size comes back and the workload is left alone for 7 days.
- Stateful sets, and workloads that Argo CD or Flux manage, are skipped unless the policy includes them. System namespaces need a policy of their own.
- A policy runs with the access of the person who saved it last, and stops when that person loses it.
- Every change is in the audit log. Settings, Notifications can send them to Teams or email.

**Sleeping** workloads have zero replicas. The number to come back to is in the annotation `kro.dev/awake-replicas`. To wake one without the console, run `kubectl scale deployment NAME -n NAMESPACE --replicas=N`. The policy then leaves it up until the next night.

**Smaller requests alone do not lower the bill.** They free room, and money is saved once there are fewer nodes. So let the cluster autoscaler shrink the pool, or lower its minimum. The console never removes nodes, disks or load balancers.

**Prices and currency** are under Settings, Costs. Prices start as public list prices in US dollars. A node costs, in this order:

1. the price of its node pool, exactly as entered
2. the price of its node type, less the discount
3. an estimate from its CPU, memory and GPUs, less the discount

There is one discount for regular nodes, such as reservations, and one for spot nodes. Spot pools are recognized on AKS, EKS, GKE and Karpenter. Workloads cost their share of the nodes they run on.

Changing the currency asks for an exchange rate and converts prices, recorded costs and, if you want, budgets once. The console does not look up rates. Costs are estimates, without network traffic or other cloud services.

## Going to production

1. **Image.** `docker build -t <registry>/kro-console:0.1.0 .`, then push it.
2. **Database.** Create an empty PostgreSQL 14 or newer database with its own user. The backend creates the tables. Use TLS across a network: `jdbc:postgresql://host/kro?sslmode=verify-full`.
3. **Configure.** The files are in [`deploy/kubernetes`](deploy/kubernetes). Frontend and backend are one image, so there is one deployment with two pods.

   | File | What to change |
   | --- | --- |
   | `kustomization.yaml` | Your registry and version, and whether to use `ingress.yaml` or `httproute.yaml` |
   | `config.yaml` | Database address, first administrators |
   | `secret.example.yaml` | Copy it to `secret.yaml` and fill it in. Git ignores the copy |
   | `ingress.yaml` or `httproute.yaml` | Host name and, for the first, the TLS secret |
   | `network-policy.yaml` | Namespaces of your ingress controller and Prometheus |
   | `postgres.yaml` | Only for trying it out, without backups |

4. **Deploy.**

   ```powershell
   kubectl apply -f deploy/kubernetes/namespace.yaml
   kubectl apply -f deploy/kubernetes/secret.yaml
   kubectl apply -k deploy/kubernetes
   kubectl -n kro-console rollout status deployment kro-console
   ```

   The [backend README](backend/README.md#settings) lists all variables. After changing one, run `kubectl -n kro-console rollout restart deployment kro-console`.
5. **Back up** the database and, separately, the encryption key. Without the key, every cluster token and every secret on the Settings page has to be entered again.

### Behind Akamai

The browser only sends GET and POST, because Akamai refuses PUT and DELETE unless they are allowed for the property. In the property:

- Allow POST.
- Do not cache `/api`, `/login` and `/oauth2`. Files under `/assets` have a hash in their name and can be cached.
- Send the host name people open to the origin (Forward Host Header: Incoming Host Header). Sign-in addresses and cookies depend on it.
- Let the origin take at least 15 seconds to answer.
- Pass the cookie `KRO_BACKEND` through. A shell lives in one pod, and this cookie keeps each person there.

Then in the console:

- Settings, System: choose **Polling**. Logs and shells then use short requests instead of a stream and a WebSocket. Everything else always does.
- Settings, Sign-in: enter `True-Client-IP` as the header with the visitor's address, after switching that header on in Akamai. Otherwise the lockout and the audit log see Akamai's address. Only do this when the ingress accepts nobody but Akamai, because anyone else could send a false address. `ingress.yaml` has a line for the allowed ranges.

What production mode and the deployment give you:

| Area | What is in place |
| --- | --- |
| Sign-in | GitHub, Microsoft Entra ID or password. Lockout after failed tries. Sessions end after 30 idle minutes and after 12 hours at most, both adjustable |
| Secrets | Cluster tokens encrypted with AES-256-GCM. The key stays outside the database and can be replaced |
| Audit | Every action, allowed or denied. The database refuses changes to entries, each entry is chained to the one before, and entries can be sent to a SIEM through the log |
| Availability | Several backends can share one database. Sign-ins survive restarts. Health checks, graceful shutdown, a disruption budget |
| Monitoring | Prometheus metrics and health on a separate port, JSON logs, a request id on every response and error |
| Network | HTTPS only, strict browser headers, network policy, an optional list of API servers that may be onboarded |
| Container | Runs without root, with a read-only file system and no extra privileges |

## Tests

```powershell
cd backend
.\gradlew test
```

```powershell
cd frontend
npm test
npm run lint
```

The backend tests run twice, on H2 and on a PostgreSQL they start themselves.

## Not tried yet

- **A real cluster.** Onboarding, reading and token replacement were tested against a simulated API server over HTTPS with its own CA.
- **Optimizing real workloads.** Policies were tested with sample clusters. Start with Recommend, then try Automatic on one development namespace.
- **The Docker image, compose file and Kubernetes files.** They were written on a computer without Docker or a cluster. A test checks that Kubernetes knows every field in the Kubernetes files, but they were never applied.
- **Akamai.** Polling, POST and the address header were tested without Akamai in between.
- **Metric queries for Istio, Spring Boot, OpenTelemetry and Kafka.** They follow the usual metric names and were only run against a simulated Prometheus.
- **Real GitHub, Entra, Teams and mail servers.** GitHub, Teams and email were tested against stand-ins on the same computer.
- **Java 21 itself.** It was built and tested on JDK 27, compiling for 21.
- **An outside security review and a load test.** Do both before many people depend on it.

Subscriptions are names you type in. They are not read from Azure, and costs are estimates, not invoices. Alert history from the last day is kept in each backend's memory, so it starts empty after a restart.
