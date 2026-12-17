# ARC Intelligence & Model Providers (`MODEL_PROVIDERS.md`)

## 1. Provider Registry & Adapters (`src/models/`)
Supported server-side adapters:
- **Groq (`groq`):** `GROQ_API_KEY`, default `openai/gpt-oss-120b` (`llama-3.1-8b-instant` for ultra-fast routing).
- **OpenAI (`openai`):** `OPENAI_API_KEY` (`gpt-4o-mini`, `o3-mini`).
- **Anthropic (`anthropic`):** `ANTHROPIC_API_KEY` (`claude-3-5-sonnet-latest`, `claude-3-5-haiku-latest`).
- **Google Gemini (`gemini`):** `GEMINI_API_KEY` (`gemini-2.5-flash`, `gemini-2.5-pro`).
- **Ollama (`ollama`):** `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`, local zero-cost inference).
- **Local OpenAI-Compatible (`openai_compatible`):** `ARC_LOCAL_LLM_BASE_URL` (LM Studio / llama.cpp / vLLM).

## 2. Routing & Reliability
- `selectModelRoute()` ranks configured providers by task complexity (`simple`, `balanced`, `reasoning`, `coding`, `vision`), `privacyMode` (`hybrid`, `local_only`, `cloud_preferred`), latency tier, and cost.
- `routeAndCompleteModel()` enforces per-request timeouts (`AbortSignal.timeout`), retries, automatic provider fallback, and records token/cost metrics in memory.
- `routeAndCompleteStructuredJson()` validates model JSON outputs against Zod schemas before ARC Core acts.
- Manage preferences at `/settings/models` (`GET`/`PATCH /api/models`).
