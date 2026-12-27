# NEXUS AI Suite

This branch adds a monochrome interface, live CLODEX model discovery, model selection in streamed chats, and bounded text/code file context.

## Features
- Live model catalog fetched from the configured CLODEX-compatible `/models` endpoint via `GET /api/models`. No fake static catalog is presented.
- Selected model ID is forwarded to the existing streaming endpoint and validated by the backend.
- Text/code attachments: up to 10 files per message, 2 MiB per file, 8 MiB total extracted text.
- Existing authentication, history, streaming, Stop and reconciliation flow are retained.
- Dark monochrome visual system and light theme, with responsive mobile layout.

## Boundaries
File attachments in this increment are text/code only. PDF, Office, images, audio/video, vector search, persistent object storage, and unbounded uploads require dedicated parsers, object storage, background processing, quotas and malware scanning. No service can provide unlimited context or unlimited provider requests.

Model availability, permissions, pricing, context limits and rate limits are controlled by CLODEX and upstream providers. Only models returned to the user's API key are selectable.

## Vercel release gate
Vercel requires persistent PostgreSQL storage. Configure `DATABASE_URL` (or `STORAGE_POSTGRES_URL`), `CLODEX_API_KEY`, and `ALLOWED_ORIGINS` in Vercel environment variables. Never commit secrets or bundle provider keys into the frontend/APK. After deployment verify guest auth, chat streaming, Stop, history and model listing.

## Android
The existing Capacitor Android project and GitHub Actions workflow remain. Set the actual HTTPS API origin as GitHub Actions Variable `VITE_API_BASE_URL` and require a successful workflow before claiming an APK exists.
