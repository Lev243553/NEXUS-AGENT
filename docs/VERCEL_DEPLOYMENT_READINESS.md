# Vercel deployment readiness

## Current state

The current implementation branch is not ready for a production Vercel deployment yet.

- `backend/server.js` starts a long-running Express listener with `app.listen()`. It must be exposed as a Vercel Node.js Function handler.
- `backend/storage.js` stores users, sessions, conversations, messages and operations in local JSON files. Vercel Function instances do not provide durable shared filesystem storage. Move these records to a managed database before enabling real user accounts.
- The API currently requires durable operation state for idempotency, Stop handling and reconciliation. Replacing JSON storage must preserve those guarantees; do not use an in-memory cache as a substitute.

## Environment variables

Add secrets in **Vercel → the NEXUS project → Settings → Environment Variables**. Select the environments that should receive each value. Do not commit secret values and do not use a `VITE_` prefix for provider credentials.

| Variable | Purpose | Secret? |
| --- | --- | --- |
| `CLODEX_API_KEY` | Server-side credential for CLODEX | Yes |
| `CLODEX_BASE_URL` | Upstream API base, defaults to `https://clodex.xyz/v1` | No |
| `CLODEX_MODEL` | Default model ID used by the backend | No |
| `ALLOWED_ORIGINS` | Comma-separated allowed browser origins | No |
| `NODE_ENV` | Set to `production` for production cookie settings | No |
| `DATABASE_URL` | To be added when managed database storage is implemented | Yes |

The following names are reserved in `.env.example` but are not active production integrations yet: `GROSH_API_KEY`, `GROSH_API_URL`, `GROSH_WEBHOOK_SECRET`, `RESEND_API_KEY`, and `EMAIL_FROM`. Do not add them unless their integrations are actually implemented and configured.

## Android build URL

`VITE_API_BASE_URL` is a public build-time setting, not a secret. Add it under **GitHub → NEXUS-AGENT → Settings → Secrets and variables → Actions → Variables**. Its value must be the final HTTPS origin of the deployed NEXUS API, without a trailing slash and without `/api`, for example `https://nexus-api.example.com`.

The Android workflow can run web checks and build the web client while this variable is empty. It skips APK packaging until a real backend URL is configured. Never put `CLODEX_API_KEY` in GitHub Variables, the Vite client, or the APK.

## Release gate

Before deploying, implement and verify:
1. A Vercel-compatible Express function entry point.
2. Managed persistent database storage and schema migrations.
3. Database-backed locking/idempotency and operation reconciliation.
4. Production CORS origins, secure session settings and health checks.
5. A successful Vercel deployment and authenticated API smoke tests.

Do not deploy the current JSON-file storage implementation as a multi-user production API.
