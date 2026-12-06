# Deployment

Deploy this project through GitHub Actions only. Merge production changes into
`main` and verify the **Deploy SIRAYA MCP to Cloudflare** workflow. For a redeploy,
dispatch the same workflow on `main`.

The workflow applies remote D1 migrations before publishing the Worker. Keep
local Wrangler usage to development, dry runs, and read-only diagnostics.

# AI inference

Register every new Worker feature that calls an AI model in `aiFeatures` in
`packages/mcp-worker/src/ai-usage.ts`. Set its model compatibility rules so
`/admin/ai` can offer an appropriate choice with a deployment default. Send
inference requests through `callAi` so usage and failures appear on the same
Admin page. Keep API keys, prompts, and response content out of the usage log.
