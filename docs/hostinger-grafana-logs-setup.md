# Hostinger VPS → Grafana Logs Dashboard

Show your Hostinger app's logs (web server, system and Docker container logs) in a Grafana dashboard.

| | Option A: Self-hosted (recommended) | Option B: Grafana Cloud Free |
|---|---|---|
| Cost | $0 extra (runs on your VPS) | $0 |
| Log volume | **Unlimited** (only your disk) | 50 GB / month |
| Retention | **As long as you want** (default here: 90 days) | 14 days |
| Maintenance | You update it (2 commands) | None |
| Setup time | ~20 min | ~15 min |

> Requires a **Hostinger VPS**. Shared, Cloud and WordPress hosting plans can't run a log agent.
> Recommended: KVM 2 (8 GB RAM) or higher if your app runs on the same VPS. KVM 1 (4 GB) works for small sites.

---

## Option A: Self-hosted Grafana + Loki + Alloy (no limits)

### 1. Prepare the VPS

SSH into your VPS (the IP is in **hPanel → VPS → Overview**):

```bash
ssh root@YOUR_VPS_IP
```

Install Docker if it isn't already installed (skip this if your VPS uses Hostinger's Docker template):

```bash
curl -fsSL https://get.docker.com | sh
```

Create the project folder:

```bash
mkdir -p /opt/logging/grafana-provisioning/datasources
cd /opt/logging
```

### 2. Create `docker-compose.yml`

```bash
nano /opt/logging/docker-compose.yml
```

```yaml
services:
  loki:
    image: grafana/loki:latest
    command: -config.file=/etc/loki/config.yml
    volumes:
      - ./loki-config.yml:/etc/loki/config.yml:ro
      - loki-data:/loki
    restart: unless-stopped
    # Not published to the internet on purpose. Loki has no login.

  grafana:
    image: grafana/grafana:latest
    ports:
      - "3000:3000"
    environment:
      - GF_SECURITY_ADMIN_USER=admin
      - GF_SECURITY_ADMIN_PASSWORD=CHANGE_ME_STRONG_PASSWORD
      - GF_USERS_ALLOW_SIGN_UP=false
    volumes:
      - grafana-data:/var/lib/grafana
      - ./grafana-provisioning:/etc/grafana/provisioning:ro
    depends_on:
      - loki
    restart: unless-stopped

  alloy:
    image: grafana/alloy:latest
    command: run /etc/alloy/config.alloy
    volumes:
      - ./config.alloy:/etc/alloy/config.alloy:ro
      - /var/log:/var/log:ro
      - /var/run/docker.sock:/var/run/docker.sock:ro
    depends_on:
      - loki
    restart: unless-stopped

volumes:
  loki-data:
  grafana-data:
```

**Change `CHANGE_ME_STRONG_PASSWORD`** before you continue.

### 3. Create `loki-config.yml` (no ingest caps, 90-day retention)

```bash
nano /opt/logging/loki-config.yml
```

```yaml
auth_enabled: false

server:
  http_listen_port: 3100

common:
  instance_addr: 127.0.0.1
  path_prefix: /loki
  storage:
    filesystem:
      chunks_directory: /loki/chunks
      rules_directory: /loki/rules
  replication_factor: 1
  ring:
    kvstore:
      store: inmemory

schema_config:
  configs:
    - from: 2024-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h

limits_config:
  retention_period: 90d          # change to 180d, 365d, or 0s (keep forever)
  ingestion_rate_mb: 32
  ingestion_burst_size_mb: 64
  max_query_lookback: 0s         # allow querying all stored history

compactor:
  working_directory: /loki/compactor
  retention_enabled: true
  delete_request_store: filesystem
```

> "Unlimited" in practice means limited by your VPS disk. Check disk usage with `df -h` and `docker system df -v`.

### 4. Connect Grafana to Loki automatically

```bash
nano /opt/logging/grafana-provisioning/datasources/loki.yml
```

```yaml
apiVersion: 1
datasources:
  - name: Loki
    type: loki
    access: proxy
    url: http://loki:3100
    isDefault: true
```

### 5. Create `config.alloy` (what logs to collect)

```bash
nano /opt/logging/config.alloy
```

```hcl
// ---------- Log files on the VPS ----------
local.file_match "files" {
  path_targets = [
    {__path__ = "/var/log/syslog",             job = "system"},
    {__path__ = "/var/log/auth.log",           job = "auth"},
    {__path__ = "/var/log/nginx/*.log",        job = "nginx"},
    {__path__ = "/var/log/apache2/*.log",      job = "apache"},
  ]
}

loki.source.file "files" {
  targets    = local.file_match.files.targets
  forward_to = [loki.write.local.receiver]
}

// ---------- Docker container logs (apps deployed via Hostinger Docker Manager) ----------
discovery.docker "containers" {
  host = "unix:///var/run/docker.sock"
}

discovery.relabel "containers" {
  targets = []
  rule {
    source_labels = ["__meta_docker_container_name"]
    regex         = "/(.*)"
    target_label  = "container"
  }
}

loki.source.docker "containers" {
  host          = "unix:///var/run/docker.sock"
  targets       = discovery.docker.containers.targets
  relabel_rules = discovery.relabel.containers.rules
  labels        = {job = "docker"}
  forward_to    = [loki.write.local.receiver]
}

// ---------- Send everything to Loki ----------
loki.write "local" {
  endpoint {
    url = "http://loki:3100/loki/api/v1/push"
  }
}
```

> If your app writes logs somewhere else (e.g. `/var/www/myapp/storage/logs/*.log`), add a line to `path_targets` **and** mount that folder into the `alloy` service in `docker-compose.yml` (`- /var/www:/var/www:ro`).

### 6. Start it

```bash
cd /opt/logging
docker compose up -d
docker compose ps          # all 3 should be "running"
docker compose logs alloy  # check for errors
```

### 7. Open the firewall for Grafana

In **hPanel → VPS → Security → Firewall**, allow:

| Port | Purpose |
|---|---|
| 22 | SSH |
| 80, 443 | Your website |
| 3000 | Grafana (better: allow only your own IP) |

**Do not** open 3100 (Loki).

### 8. Log in and view logs

1. Open `http://YOUR_VPS_IP:3000` and log in with `admin` and your password.
2. Go to **Explore → Loki** and try:

| What | Query |
|---|---|
| All nginx logs | `{job="nginx"}` |
| Server errors (5xx) | `{job="nginx"} \|~ "\" 5\\d\\d "` |
| Not found (404) | `{job="nginx"} \|= "\" 404 "` |
| A specific app container | `{container="my-app"}` |
| Errors in any container | `{job="docker"} \|~ "(?i)error\|exception"` |
| SSH login failures | `{job="auth"} \|= "Failed password"` |

3. Build a dashboard: **Dashboards → New → Add visualization → Loki**. Good starter panels:
   - **Requests per minute:** `sum(count_over_time({job="nginx"}[1m]))` (Time series)
   - **5xx errors per minute:** `sum(count_over_time({job="nginx"} |~ "\" 5\\d\\d " [1m]))` (Time series)
   - **Top IPs:** `topk(10, sum by (ip) (count_over_time({job="nginx"} | regexp "^(?P<ip>\\S+)" [1h])))` (Bar chart)
   - **Live logs:** `{job=~"nginx|docker"}` (Logs panel)

### 9. Add an alert

1. **Alerting → Contact points → Add**, choose Email (or Slack/Telegram) and save.
   (Email needs SMTP. Add `GF_SMTP_ENABLED=true`, `GF_SMTP_HOST`, `GF_SMTP_USER`, `GF_SMTP_PASSWORD` and `GF_SMTP_FROM_ADDRESS` to the grafana environment. Slack and Telegram need no SMTP.)
2. **Alerting → Alert rules → New alert rule**
   - Query: `sum(count_over_time({job="nginx"} |~ "\" 5\\d\\d " [5m]))`
   - Condition: **IS ABOVE 20**
   - Evaluate every **1m**, for **5m**
   - Send to your contact point.

### 10. (Optional) Put Grafana on a domain with HTTPS

Point a subdomain like `logs.yourdomain.com` (an A record to your VPS IP in **hPanel → Domains → DNS**), then use a reverse proxy (Nginx + Certbot, Traefik, or Caddy) to `localhost:3000`. After that, close port 3000 in the firewall.

### Maintenance

```bash
cd /opt/logging
docker compose pull && docker compose up -d   # update everything
df -h                                         # watch disk space
```

---

## Option B: Grafana Cloud Free (quickest, has limits)

Limits: 50 GB of logs per month and 14-day retention. The Pro plan removes them (from $19/month plus usage).

1. **Sign up** at [grafana.com](https://grafana.com) and create a free stack.
2. In Grafana Cloud, go to **Connections → Add new connection → Linux Server** (or **Nginx** / **Apache**). It generates a one-line command that installs Alloy with your credentials already filled in.
3. **SSH into your Hostinger VPS** (`ssh root@YOUR_VPS_IP`) and paste that command.
4. Open the integration's **prebuilt dashboards** (request rates, 4xx/5xx errors, top IPs and URLs), or build your own in **Explore → Loki** using the queries in Option A, step 8.
5. **Add an alert**, for example *5xx errors > 20 in 5 minutes → email me* (same query as Option A, step 9). Grafana Cloud sends email without SMTP setup.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Can't open Grafana | Check port 3000 in the hPanel firewall; run `docker compose ps` |
| "No data" in Explore | Run `docker compose logs alloy`, check the log paths exist (`ls /var/log/nginx`), widen the time range |
| Docker logs missing | Make sure `/var/run/docker.sock` is mounted in the alloy service |
| Loki errors about retention | Confirm `compactor.retention_enabled: true` and `delete_request_store` are set |
| Disk filling up | Lower `retention_period` in `loki-config.yml`, then `docker compose restart loki` |
