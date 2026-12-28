# NEXUS AI OS workspace

Added as an isolated feature branch increment. The existing MVP interface and APIs are retained.

## Included
- Dedicated \`/studio.html\` multi-page workspace.
- Provider adapters for CLODEx, OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, Groq, Mistral, xAI, Together AI, Fireworks, Perplexity, Cerebras and NVIDIA NIM.
- Live model discovery via provider model endpoints where available, plus manual Model ID entry.
- Server-side streaming proxy for OpenAI-compatible, Anthropic Messages and Gemini APIs.
- Model comparison (AI Council), role-based agent prompts, research-report drafting, local code editor and sandboxed HTML preview, text-file attachments, local chat history and editable local memory, browser speech input where supported.
- API keys are held only in tab memory and sent to the server for each request. They are not persisted by Studio.

## Limits
A provider entry does not grant account access, credits or model availability. "All models" means models exposed by the connected provider API, not every model on the internet. Research is model-assisted drafting, not live web search. The code editor previews HTML in a sandboxed iframe; there is no server terminal or arbitrary code execution. PDF/DOCX/XLSX parsing, image generation, persistent encrypted key vault, and native voice streaming are not part of this increment. Voice depends on browser Web Speech API support.

Set \`ALLOWED_ORIGINS\` to the exact deployed app origin if browser requests use cross-origin cookies. Never put provider keys in Vite/Vercel client variables. Existing \`CLODEX_API_KEY\` remains the server-side fallback for the original MVP route only.

No npm install, build, typecheck, lint, test or APK command is claimed as run by this GitHub edit.
