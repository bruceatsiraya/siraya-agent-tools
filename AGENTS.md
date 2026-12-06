# Deployment

Deploy this project through GitHub Actions only. Merge production changes into
`main` and verify the **Deploy SIRAYA MCP to Cloudflare** workflow. For a redeploy,
dispatch the same workflow on `main`.

The workflow applies remote D1 migrations before publishing the Worker. Keep
local Wrangler usage to development, dry runs, and read-only diagnostics.
