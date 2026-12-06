# Deploy the SIRAYA MCP Worker to Cloudflare

The Worker is configured for:

```text
siraya-mcp.bruceatsiraya.xyz
```

Current deployed Worker:

```text
Worker: siraya-mcp-worker
Cloudflare account: Sry_int (ab9ae397d12c06738bd3c9b984633a33)
Public URL: https://siraya-mcp.bruceatsiraya.xyz
Worker URL: disabled; production is available only through the public FQDN
Cron: 0 18 * * *
KV namespace: 660bb2ea88d54a4e8fc2896033cf3d0c
Preview KV namespace: 358ad061f635493bbef51b0141a8f741
D1 database: 4fb97140-daf5-42d2-837a-cc3378811abc
```

## Production Deployment

Production is deployed by GitHub Actions. A push to `main` automatically runs
type checking and deploys the Worker when application or workflow files change.
The workflow can also be started manually from **Actions > Deploy SIRAYA MCP to
Cloudflare > Run workflow**.

Configure these GitHub Actions secrets in the `production` environment or at
repository level:

```text
CLOUDFLARE_ACCOUNT_ID=ab9ae397d12c06738bd3c9b984633a33
CLOUDFLARE_API_TOKEN=<Cloudflare API token with Workers deployment access>
```

`SIRAYA_API_KEY`, `ADMIN_TOKEN`, and application credentials remain Cloudflare
Worker secrets. They are not stored in GitHub and are preserved across GitHub
deployments.

## Prerequisites

- Cloudflare account access for the `bruceatsiraya.xyz` zone.
- Wrangler authenticated locally.
- SIRAYA API key.

The deployment is pinned to its Cloudflare account with `account_id` in
`packages/mcp-worker/wrangler.toml`. This prevents Wrangler from accidentally
using resource IDs from another authenticated account.

## 1. Install Dependencies

```bash
pnpm install
```

On Windows PowerShell, if `npm.ps1` is blocked by execution policy, use the bundled `pnpm.cmd` or call `npm.cmd` instead of `npm`.

## 2. Create KV Namespace

```bash
npx wrangler@latest kv namespace create SIRAYA_REGISTRY
npx wrangler@latest kv namespace create SIRAYA_REGISTRY --preview
```

Copy the returned IDs into:

```text
packages/mcp-worker/wrangler.toml
```

Replace:

```toml
id = "REPLACE_WITH_KV_NAMESPACE_ID"
preview_id = "REPLACE_WITH_PREVIEW_KV_NAMESPACE_ID"
```

## 3. Add Secrets

```bash
npx wrangler@latest secret put SIRAYA_API_KEY --config packages/mcp-worker/wrangler.toml
npx wrangler@latest secret put ADMIN_TOKEN --config packages/mcp-worker/wrangler.toml
```

The Worker `SIRAYA_API_KEY` is a dedicated registry-sync key used only by scheduled and manual refresh. Browser administrators sign in at `/admin`; `ADMIN_TOKEN` is an optional emergency CLI credential. Each agent supplies its own SIRAYA API key for model invocation.

On Windows PowerShell, use `npx.cmd` if `npx.ps1` is blocked:

```powershell
npx.cmd wrangler@latest secret put SIRAYA_API_KEY --config packages/mcp-worker/wrangler.toml
npx.cmd wrangler@latest secret put ADMIN_TOKEN --config packages/mcp-worker/wrangler.toml
```

## 4. Deploy through GitHub Actions

Merge the change into `main` and monitor the deployment workflow. To redeploy
the current `main`, run **Deploy SIRAYA MCP to Cloudflare** from the Actions tab.
The workflow applies pending production D1 migrations before deploying the Worker.

## 5. Verify

```bash
curl https://siraya-mcp.bruceatsiraya.xyz/health
curl https://siraya-mcp.bruceatsiraya.xyz/registry
```

Expected health response:

```json
{
  "ok": true,
  "service": "siraya-mcp-worker"
}
```

The deployment in this workspace has already verified:

```text
GET  https://siraya-mcp.bruceatsiraya.xyz/health
POST https://siraya-mcp.bruceatsiraya.xyz/mcp  initialize
```

The daily refresh requires the Worker's dedicated registry-sync `SIRAYA_API_KEY`. Model invocation tools use the calling agent's own SIRAYA API key instead.

## 6. Trigger Manual Registry Refresh

```bash
curl -X POST https://siraya-mcp.bruceatsiraya.xyz/refresh \
  -H "Authorization: Bearer <ADMIN_TOKEN>"
```

## Domain Routing Notes

`wrangler.toml` uses:

```toml
workers_dev = false
preview_urls = false
routes = [
  { pattern = "siraya-mcp.bruceatsiraya.xyz", custom_domain = true }
]
```

Cloudflare manages the DNS record and TLS certificate for the Custom Domain.
Do not create a separate A, AAAA, or CNAME record for `siraya-mcp`; an existing
record with that name prevents Wrangler from provisioning the Custom Domain.
The `workers.dev` and preview URLs are disabled so production traffic uses the
stable public FQDN only.
