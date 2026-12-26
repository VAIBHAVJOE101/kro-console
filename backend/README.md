# KRO backend

The API behind the console. Java 21, Spring Boot 4, Gradle with the Groovy DSL, the fabric8 Kubernetes client, and PostgreSQL, or H2 on your own computer.

## Commands

| Command | What it does |
| --- | --- |
| `.\gradlew bootRun` | Start on http://localhost:8080 with H2, kept in `data/`, or with the PostgreSQL named in `KRO_DB_URL` |
| `.\gradlew bootTestRun` | The same with a real PostgreSQL that Gradle downloads, to try changes on the production database |
| `.\gradlew test testH2` | Run the tests on a PostgreSQL they start themselves, and on H2 |
| `.\gradlew build` | Test and build `build/libs/kro-backend-0.1.0.jar`. Includes `../frontend/dist` if it exists |

Any JDK from 21 up works. The classes are always compiled for Java 21.

## Settings

Most settings are on the [Settings page](../README.md#settings-page) and stored in the database: schedules, limits, sessions, metric queries, sign-in, notifications and prices. The variables below are what the backend needs before it can read them, and starting values that count until somebody saves the page. They are defined in `src/main/resources/application.yml`. Each may instead be a file of the same name in `/run/secrets/kro` (or `KRO_SECRETS_DIR`), as Docker and Kubernetes mount secrets.

| Variable | Default | Meaning |
| --- | --- | --- |
| `KRO_PORT` | `8080` | Port |
| `KRO_ADDRESS` | `127.0.0.1` | Address to listen on. The default accepts only this computer |
| `SPRING_PROFILES_ACTIVE` | empty | Set to `production`: no sample data, an encryption key is required, cookies need HTTPS, and it listens on all addresses |
| `KRO_DB_URL` | H2 in `./data/kro` | `jdbc:postgresql://host/kro` for PostgreSQL 14 or newer. Tests use 18. Production refuses H2 |
| `KRO_DB_USER`, `KRO_DB_PASSWORD` | `kro`, empty | Database account. It must own the database, so it can create tables |
| `KRO_DB_POOL` | `10` | Connections per backend |
| `KRO_ENCRYPTION_KEY` | empty | 32 random bytes in base64, from `openssl rand -base64 32`. Needed to onboard with a token. With local H2, one is created in `data/encryption.key` |
| `KRO_ENCRYPTION_OLD_KEYS` | empty | Earlier keys, separated by commas. See below |
| `KRO_ALLOWED_API_SERVERS` | any | Hosts that may be onboarded, such as `*.azmk8s.io,10.0.0.4`. Starting value |
| `KRO_SESSION_MAX` | `12h` | Longest time before signing in again. Starting value |
| `KRO_MANAGEMENT_PORT`, `KRO_MANAGEMENT_ADDRESS` | `8081`, `127.0.0.1` | Health and metrics. No sign-in, so do not publish this port |
| `KRO_AUDIT_STDOUT` | `off` | Set to `info` to also write audit entries to the log |
| `LOGGING_STRUCTURED_FORMAT_CONSOLE` | empty | Set to `ecs` for JSON log lines |
| `KRO_KUBECONFIG` | empty | Path to a kubeconfig. Empty means `KUBECONFIG`, then `~/.kube/config` |
| `KRO_SAMPLE` | `true` | Sample clusters and people |
| `KRO_SAMPLE_PASSWORD` | in `application.yml` | Password of the sample people |
| `KRO_ADMINS` | empty | Who becomes platform admin at first sign-in, separated by commas: `github:octocat,entra:me@example.com` |
| `KRO_ADMIN_EMAIL`, `KRO_ADMIN_PASSWORD` | empty | A first password account, made platform admin. At least 12 characters |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | empty | Turns on GitHub sign-in. Used until GitHub is saved on the Settings page |
| `KRO_GITHUB_ORGS` | empty | Organizations whose members may sign in, separated by commas. Without one, only people in `KRO_ADMINS` get in |
| `KRO_GITHUB_DEFAULT_ROLE` | `viewer` | Role id that members get everywhere |
| `KRO_GITHUB_URL` | `https://github.com` | Address of your GitHub Enterprise Server |
| `KRO_WEBHOOK_HOSTS` | empty | More hosts that Teams messages may go to, besides `*.logic.azure.com` and `*.api.powerplatform.com`. Starting value |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | empty | Turns on Microsoft sign-in. Used until it is saved on the Settings page |
| `KRO_SECURE_COOKIE` | `false` | `true` in production. Browsers then only send the session over HTTPS |
| `KRO_FORWARD_HEADERS` | `none` | `framework` in production, which trusts the proxy in front. Never expose the backend directly with it |

Before opening the console to other computers, set `KRO_SAMPLE=false` or your own `KRO_SAMPLE_PASSWORD`. The backend refuses to start on a public address with the published sample password.

## Sign-in

**GitHub.** Set it up on the [Settings page](../README.md#settings-page) or with the variables above. Only active members of the listed organizations get in, plus people in `KRO_ADMINS`, so a wrong name cannot lock everyone out. The default role is a grant to the group `github:<organization>`. Teams become groups too, named `github:<organization>/<team>`.

**Microsoft Entra ID, for Azure DevOps.** Azure DevOps organizations sign in through Entra. Register an app in your tenant with a Web redirect ending in `/login/oauth2/code/entra`, and create a client secret. A real tenant id is required.

**Password.** Set `KRO_ADMIN_EMAIL` and `KRO_ADMIN_PASSWORD` for the first account. Five wrong tries lock that email and address for 15 minutes, and thirty lock the address. Settings, Sign-in can change that.

Someone who signs in without a grant sees nothing until an admin grants a role.

## Local database

H2 is for one backend on your own computer. It has the same tables, but it does not block changes to audit entries, so there only Verify integrity shows them. Data does not move from H2 to PostgreSQL. Migrations for both are in `db/migration`, and what only one understands is in `db/vendor`.

## Cluster tokens

A token is encrypted with AES-256-GCM and tied to its cluster before it is stored. No API call returns it, and it is kept out of logs and the audit log. The backend only sends it over HTTPS, checks the server's certificate, and never connects to link-local addresses, where cloud metadata services live.

To change the encryption key, put the new one in `KRO_ENCRYPTION_KEY` and the old one in `KRO_ENCRYPTION_OLD_KEYS`, then restart. The backend encrypts every token and settings secret again, and the old key can be removed.

## Background jobs

`jobs/Jobs` runs everything that happens by itself. It looks once a second for what is due, and reads the schedule from the settings each time, so a change needs no restart. The last run of each job is in the table `job_run`.

| Job | Usual | Does |
| --- | --- | --- |
| `measure` | `2m` | Reads use of every workload |
| `optimize` | `1m` | Applies policies |
| `alerts` | `30s` | Looks for alerts to announce |
| `budgets` | `1h` | Compares forecasts with budgets |
| `messages` | `3s` | Delivers waiting messages. Always on |
| `cleanup` | `6h` | Removes old records. Always on |

## Notifications

Messages wait in the `notification` table and are sent in the background, up to six times over about two hours. Settings, Notifications shows the latest ones and why they failed. New alerts are looked for every 30 seconds unless you change the schedule, and those found together go out as one message. Each alert is announced once.

## Optimization

`UsageSampler` reads current use from metrics-server and keeps the highest value per container and hour for 8 days, so Prometheus is not needed. Clusters without metrics-server get costs, but no recommendations.

- The next CPU request is the 95th percentile of the hourly peaks of 7 days plus the headroom. The next memory request is the highest use plus the headroom.
- Differences under 10% or under 10m and 32 MiB are ignored. Limits are never lowered. A container that was killed for memory gets 20% or 100 MiB more than its limit, whichever is larger.
- CPU or memory is left alone when a HorizontalPodAutoscaler scales by it. Workloads with a VerticalPodAutoscaler are skipped.
- A deployment counts as unused when its CPU stayed at or below 5m for 72 hours. KEDA workloads are never proposed.
- A lease in the database makes sure that only one backend applies policies.
- The cluster account needs to update deployments, stateful sets and daemon sets. `deploy/cluster-access/read-only.yaml` is enough for recommendations.
- Disconnecting a cluster wakes its sleeping workloads first.

## Several backends

Backends keep nothing important in memory except open shells. With polling, the proxy has to send each person to the same backend, or a shell is not found. The files in `deploy/kubernetes` use a cookie for that. A WebSocket stays on one backend by itself. Sessions, lockouts, clusters and the audit log are in PostgreSQL. A replaced token or disconnected cluster is noticed at the next request, and a changed grant within five seconds. Sample data is the exception: each backend simulates its own, so use one backend with it.

| Path | Use |
| --- | --- |
| `/livez`, `/readyz` on the main port | Is it running, and can it reach the database |
| `/actuator/prometheus` on the management port | Metrics |

## How data flows

`ClusterGateway` is the one interface to a cluster. It has two implementations:

- `kubernetes/KubernetesGateway` talks to a real API server. It reads the kinds the server offers, then handles every object as plain JSON, so custom resources need no extra code. List results are shared for 4 seconds, so many viewers do not mean many calls.
- `sample/SampleGateway` holds the invented clusters in memory and imitates the controllers, so scaling, rollouts and failures behave believably.

Everything above it is the same for both:

```
api/ (HTTP, SSE, WebSocket)
  -> access/ (is this person allowed?)
  -> cluster/ (do it)  -> ClusterGateway -> kubernetes/ or sample/
  -> audit/ (record it, allowed or denied)
```

| Package | Contents |
| --- | --- |
| `api` | Controllers, log stream, shell socket, both also as polling, error format |
| `access` | People, roles, grants, and the policy that decides |
| `alert` | Alerts, with acknowledge and silence |
| `audit` | Append-only log, each entry hashed with the one before |
| `cluster` | Resource operations, fleet summaries, secret masking |
| `optimize` | Costs, measurements, recommendations, policies and automatic changes |
| `jobs` | Schedules of everything that runs by itself |
| `kubernetes` | Connecting by token or kubeconfig, real clusters, Prometheus |
| `sample` | Sample clusters, logs, metrics, shell |
| `security` | Sign-in, sessions, OAuth, startup checks |

The database refuses to change or delete audit entries. Someone with full database rights could switch that off, so Verify integrity recomputes the whole chain and finds changed or removed entries. It cannot tell if the newest entries were cut off the end. Setting `KRO_AUDIT_STDOUT=info` and collecting the log elsewhere covers that.

### Prometheus

Give each cluster's Prometheus address when you onboard it. The queries are in `kubernetes/Queries.java` and can be replaced under Settings, Metrics. Queries for a whole cluster assume ingress-nginx until you choose another gateway there. For one application the backend tries your own query, Istio, Spring Boot and OpenTelemetry, and uses the first that has data. Without Prometheus the charts over time stay empty and everything else works.

## API

There are only GET and POST, because some networks refuse PUT and DELETE. A POST to an object changes it, and a POST to its address plus `/delete` removes it. Everything is under `/api` and needs a session, except `/api/auth`. Changes need the `XSRF-TOKEN` cookie sent back as the `X-XSRF-TOKEN` header. Errors are `application/problem+json`, and `detail` is a sentence you can show to people.

| Path | Purpose |
| --- | --- |
| `GET /auth/options`, `POST /auth/login`, `POST /logout` | Sign in and out |
| `GET /session`, `POST /session/view-as` | Who I am, and seeing the console as someone else |
| `GET /fleet`, `GET /clusters/{cluster}` | Summaries. One cluster also lists its kinds and namespaces |
| `GET /metrics`, `GET /clusters/{cluster}/metrics/{pods\|nodes}`, `GET /clusters/{cluster}/usage` | Charts and current use |
| `GET, POST /clusters/{cluster}/resources/{kind}` | List and create |
| `GET, POST /clusters/{cluster}/resources/{kind}/{namespace}/{name}`, `POST .../{name}/delete` | One object. Use `-` as the namespace for cluster-wide kinds |
| `POST .../{name}/actions/{action}`, `POST .../{name}/reveal` | Scale, restart, roll back and so on; show a secret value |
| `GET /clusters/{cluster}/logs/{namespace}/stream`, `.../text` | Live logs and download |
| `GET /clusters/{cluster}/logs/{namespace}/since` | New log lines without a stream |
| `WS /ws/exec` | Shell in a container |
| `POST /shell`, `POST /shell/{id}/{input\|output\|close}` | The same without a WebSocket |
| `GET /clusters/{cluster}/traffic` | Requests, Kafka and network of one workload |
| `POST /onboarding/test`, `POST /onboarding/kubernetes` | Test and connect a cluster: `server`, `token`, `certificate` |
| `POST /clusters/{cluster}/credentials` | Replace its token |
| `POST /subscriptions`, `POST /subscriptions/{id}`, `POST /subscriptions/{id}/delete`, `GET /tenants` | Manage subscriptions |
| `GET /settings`, `POST /settings/{github\|email\|teams\|notices\|requests}`, `POST /settings/test/{teams\|email}` | The Settings page. Secrets are never returned |
| `GET /settings/system`, `POST /settings/{jobs\|limits\|connection\|sessions\|queries\|entra}`, `POST /settings/jobs/{id}/run`, `POST /settings/queries/try` | How the console itself works |
| `GET, POST /requests`, `POST /requests/{id}/{approve\|deny}`, `POST /requests/{id}/delete` | Access requests |
| `GET /optimize?cluster=` | Costs, recommendations and unused objects |
| `POST /optimize/apply`, `GET /optimize/changes`, `POST /optimize/changes/{id}/undo` | Apply recommendations, see and undo changes |
| `GET, POST /optimize/policies`, `POST /optimize/policies/{id}`, `POST /optimize/policies/{id}/delete`, `GET, POST /optimize/prices`, `POST /optimize/currency` | Policies, prices and currency |
| `GET /search`, `/alerts`, `/audit`, `/access`, `/onboarding` | The other pages |

`{kind}` is the plural name, such as `pods`, and `plural.group` for custom resources, such as `certificates.cert-manager.io`.

## Sample data

Sample clusters start with 96 invented hours of measurements and 30 days of costs, so the Optimize page has something to show. Real clusters start empty.

`src/main/resources/sample/estate.json.gz` is generated from the design prototype. Run `node tools/export-sample.mjs` after changing the prototype's data.
