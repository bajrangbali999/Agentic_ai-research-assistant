# AI Research Assistant

An agentic research app: it plans search queries, retrieves live web sources via Tavily,
filters and deduplicates the evidence, and writes a cited summary using Groq.

## Run Locally

**Prerequisites:** Node.js 22+

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env.local` and set:
   - `GROQ_API_KEY` (https://console.groq.com/keys)
   - `TAVILY_API_KEY`
3. Start the app: `npm run dev`

## Models

Models are tried in order and the next one is used if the current one fails or is rate-limited.
Defaults: `llama-3.3-70b-versatile` -> `openai/gpt-oss-20b` -> `llama-3.1-8b-instant`.
Override with `GROQ_PRIMARY_MODEL`, `GROQ_FALLBACK_MODEL`, `GROQ_SECONDARY_FALLBACK_MODEL`.
