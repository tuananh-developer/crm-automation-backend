# CRM production deployment: Vercel + Ubuntu VPS + Docker Hub + SSH

## Architecture

- Vercel hosts the Next.js frontend.
- One Ubuntu VPS runs NestJS Backend, PostgreSQL, RabbitMQ, n8n, and Caddy with Docker Compose.
- PostgreSQL business data is persisted in the `postgres_data` Docker volume; n8n SQLite data is persisted in `n8n_data`.
- GitHub Actions runs CI for pull requests and pushes to `main`. A successful CI run on `main` pauses at the protected `production` environment and waits for your manual approval.
- Only after approval does GitHub Actions build the backend and deployment-config images, push immutable commit tags plus moving `latest` tags to Docker Hub, then connect to the VPS over SSH.
- The VPS does not build from source. It pulls the immutable image, runs migrations, recreates the required containers, and verifies the backend health endpoint.
- Caddy is the public ingress for the API and n8n webhook/form endpoints only. SSH local port forwarding provides private access to the n8n editor; no VPN or extra public port is required.

This is a single-server deployment and is not highly available. 4 GiB RAM is strongly recommended; 8 GiB is preferred. The deployment script does not enforce a RAM threshold, so a smaller VPS may still attempt deployment, but memory pressure can cause containers to be killed/restarted or the deployment to fail. Swap can reduce some out-of-memory failures but does not replace RAM.

## Public and private endpoints

| Service | Access |
| --- | --- |
| CRM API | Public HTTPS through Caddy at `API_DOMAIN` |
| n8n production/test webhooks | Public HTTPS through Caddy at `N8N_WEBHOOK_DOMAIN`, limited to webhook/form paths |
| n8n Editor and REST API | SSH local-forward tunnel to `127.0.0.1:5678`; never public |
| RabbitMQ and RabbitMQ Management | Docker internal network only |
| Backend, n8n, and PostgreSQL ports | Not exposed to the public network |
| VPS administration | SSH; n8n editor is accessible only through an SSH local-forward tunnel |

Caddy returns 404 for the root path and every non-webhook/form path on the public n8n hostname. This keeps the editor and n8n REST API off the public ingress. The n8n container publishes port 5678 on host loopback only. To use the editor, create an SSH tunnel from your workstation; the editor is not exposed on the VPS public interfaces.

The n8n editor and webhook URLs intentionally use different hostnames. This follows n8n's reverse-proxy guidance for separating the editor from public webhooks and forms. Do not add a catch-all reverse proxy for the n8n webhook hostname.

## VPS requirements

- Ubuntu 24.04 LTS or newer, x86_64.
- 4 GiB RAM strongly recommended; 8 GiB preferred. Smaller instances are not blocked by the deploy script but may run out of memory under load.
- At least 30 GiB disk recommended for images, logs, and persistent data.
- Docker Engine and Docker Compose v2.
- Public DNS names for `API_DOMAIN` and `N8N_WEBHOOK_DOMAIN`, both pointing to the VPS.
- Inbound TCP 80 and 443 for Caddy. Do not expose 3000, 5672, 15672, 5678, or 5432 publicly.
- SSH access for the GitHub Actions deploy user. Use a dedicated key and passwordless sudo.

The deployment script does not block on detected RAM. Monitor memory and container restarts closely on smaller VPS plans.

## One-time VPS setup

Docker Engine and Compose must already be installed. The deployment files are distributed through the config image; no Git checkout is needed on the VPS.

After the first approved release has published `config-latest`, run on the VPS:

```bash
sudo mkdir -p /opt/crm-automation-backend
sudo docker pull tanhisme/crm-automation-backend:config-latest
sudo docker run --rm -v /opt/crm-automation-backend:/target tanhisme/crm-automation-backend:config-latest
# The config installer creates .env.production from the example only when missing.
# Do not overwrite an existing production environment file.
sudo chmod 600 /opt/crm-automation-backend/deploy/.env.production
sudo nano /opt/crm-automation-backend/deploy/.env.production
```

Fill all required values: public API/webhook domains, ACME email, Vercel frontend origin, the localhost-only n8n editor settings from the example, and unique random secrets for PostgreSQL, RabbitMQ, JWT, n8n API/webhook, and n8n encryption. Configure AI and SMTP only when needed. The example memory limits are for the 4 GiB baseline; increase them only on larger VPS plans.

Validate without printing secrets:

```bash
sudo bash /opt/crm-automation-backend/deploy/check-env.sh
sudo docker compose --env-file /opt/crm-automation-backend/deploy/.env.production -f /opt/crm-automation-backend/deploy/compose.production.yml config --quiet
```

Keep the n8n editor private; do not publish port 5678 or change its `127.0.0.1` bind. Tailscale is not required. From your workstation, run `ssh -N -L 5678:127.0.0.1:5678 <deploy-user>@<VPS_PUBLIC_IP>`, then open `http://localhost:5678/` in your browser. Keep the SSH session running while using the editor.

The config installer preserves an existing `.env.production`; it never overwrites production secrets. Preserve `N8N_ENCRYPTION_KEY` after n8n stores credentials. Never run `docker compose down -v`.

## Vercel frontend configuration

In the Vercel project for the frontend, set the production API base URL to the public API endpoint:

```dotenv
NEXT_PUBLIC_API_BASE_URL=https://api.<VPS_PUBLIC_IP>.nip.io/api/v1
```

Use the actual `API_DOMAIN` configured on the VPS (or your custom API domain), then redeploy the frontend. In the backend `.env.production`, `FRONTEND_URL` must be the exact Vercel production origin only, for example `https://crm-automation-frontend.vercel.app` (no path).

## GitHub Actions approval gate

Create the repository environment **before merging this workflow change**:

1. Open **Settings → Environments → New environment**.
2. Name it exactly `production`.
3. Under **Deployment protection rules**, enable **Required reviewers** and add your GitHub account.
4. Leave **Prevent self-review** unchecked so you can approve releases triggered by your own merge.
5. Save the protection rules.

After CI passes on `main`, the release job displays **Waiting**. Open the Actions run, select **Review deployments**, then choose **Approve and deploy**. Rejecting the pending job prevents both Docker Hub publishing and VPS deployment.

This repository is public, so required reviewers are available on GitHub Free. See [GitHub environment approvals](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) and [reviewing deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments).

## GitHub Actions variables and secrets

Repository variable:
- `DOCKERHUB_USERNAME=tanhisme`

Repository secret:
- `DOCKERHUB_TOKEN`: Docker Hub PAT with Read & Write access to `tanhisme/crm-automation-backend`.

Environment secrets under `production`:
- `VPS_HOST`: VPS public IP or hostname.
- `VPS_USER`: SSH account used by Actions.
- `VPS_SSH_PRIVATE_KEY`: private key corresponding to the public key installed for that account.
- `VPS_KNOWN_HOSTS`: pinned SSH host-key line(s), verified out-of-band.
- `VPS_SSH_PORT`: optional; defaults to `22`.

The deploy account must be able to run `sudo -n` and Docker without an interactive password prompt. No AWS keys, EC2 variables, or SSM permissions are used.

For the first setup, leave VPS secrets absent: the first approved run will publish images and explicitly skip VPS deployment. Finish the one-time server setup, configure SSH, then add the environment secrets. Following approved releases deploy automatically.

## Release lifecycle

1. Pull request: CI checks code, tests, migrations, Compose, and the deployment bundle. No image is published.
2. Merge to `main`: CI runs again for the merge commit.
3. CI passes: the release job pauses at the protected `production` environment. Docker Hub has not been changed yet.
4. You approve: GitHub Actions builds and pushes `sha-xxxxxxx`, `latest`, `config-sha-xxxxxxx`, and `config-latest` tags.
5. When VPS secrets are configured, Actions connects by SSH, installs the matching config bundle without overwriting `.env.production`, pulls the immutable backend image, runs migrations, restarts the required containers, keeps the n8n editor loopback-only, and checks `/api/v1/health`.
6. Every step and log is visible in the same GitHub Actions run. Stale releases are refused if `main` advances.

The VPS only pulls and runs prebuilt images. Docker build time and resource usage stay on GitHub-hosted runners.

## Operations

```bash
sudo docker compose --env-file /opt/crm-automation-backend/deploy/.env.production -f /opt/crm-automation-backend/deploy/compose.production.yml ps
sudo docker compose --env-file /opt/crm-automation-backend/deploy/.env.production -f /opt/crm-automation-backend/deploy/compose.production.yml logs --tail=150 backend backend-migrate postgres n8n rabbitmq caddy
ssh -N -L 5678:127.0.0.1:5678 <deploy-user>@<VPS_PUBLIC_IP>
```

Back up PostgreSQL regularly and preserve Docker volumes (especially `postgres_data`, `n8n_data`, and `rabbitmq_data`). Do not use `docker compose down -v`.
