# DEVI – Women Safety App

| Folder | What it is |
|---|---|
| [backend/](backend/) | Node.js Express REST API + WebSocket (port 5005) |
| [frontend/](frontend/) | Flutter user app (Android / iOS / Web) |
| [web/](web/) | React + Vite admin dashboard & public live tracking page |
| [deploy/nginx/](deploy/nginx/) | Hostinger NGINX configs (API + web) |
| [docs/](docs/) | System architecture & end-to-end flow |

New to the project? Start with [docs/PROJECT_HANDOVER.md](docs/PROJECT_HANDOVER.md) (what DEVI is and everything done so far), then [docs/RUNBOOK.md](docs/RUNBOOK.md) (every command: setup, deploy, admin accounts, database, release).

Full technical details: [docs/DEVI_SYSTEM_ARCHITECTURE.md](docs/DEVI_SYSTEM_ARCHITECTURE.md).

## Deploy (Hostinger)

```bash
cd /var/www/DEVI_APP
git pull
cd backend && npm ci --omit=dev && pm2 restart devi-backend
cd ../web && npm ci && npm run build   # served from web/dist
```

Never `pm2 restart all`: other apps share this pm2. More in [docs/RUNBOOK.md](docs/RUNBOOK.md).

NGINX configs in `deploy/nginx/` are reference copies. After editing one, copy it to the server's NGINX config folder and reload NGINX.
