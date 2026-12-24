# Shop Agent web app

Next.js + shadcn/ui. `/api/*` is proxied to the agent server (`SERVER_GATEWAY_URL`, default `http://127.0.0.1:4000`). Responses are streamed so chat events arrive live.

```bash
bun install
bun run dev
```
