import crypto from 'node:crypto';
import type {
  ResearchPlan,
  ResearchReport,
  ResearchSession,
  ResearchStreamEvent,
  VerifiedSource,
} from '../src/types/research.ts';
import {
  AgentWorkflowError,
  sanitizePublicHttpUrl,
  searchTavily,
  type TavilySearchResultItem,
} from './tavilyClient.ts';

interface CandidateSource {
  candidateIndex: number;
  title: string;
  websiteName: string;
  url: string;
  dedupeKey: string;
  content: string;
  score: number;
  publishedDate?: string;
}

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

class GroqHttpError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GroqHttpError';
    this.status = status;
  }
}

function getGroqApiKey(): string {
  const apiKey = (process.env.GROQ_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GROQ_API_KEY') {
    throw new AgentWorkflowError(
      'GROQ_NOT_CONFIGURED',
      'The Groq AI service is not configured because GROQ_API_KEY is missing on the server. Please add it to your .env file or server environment.',
      false
    );
  }
  return apiKey;
}

interface GroqChatOptions {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  temperature: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  signal: AbortSignal;
}

/** One Groq chat-completion request in JSON mode. Returns the raw message text. */
async function groqChatJson(opts: GroqChatOptions): Promise<string> {
  const body: Record<string, unknown> = {
    model: opts.model,
    messages: [
      { role: 'system', content: opts.system },
      { role: 'user', content: opts.user },
    ],
    response_format: { type: 'json_object' },
    temperature: opts.temperature,
    max_completion_tokens: opts.maxTokens,
    stream: false,
  };
  if (opts.reasoningEffort) {
    body.reasoning_effort = opts.reasoningEffort;
  }

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as { error?: { message?: string; code?: string } };
      if (errJson.error?.message) {
        detail = `${errJson.error.code ? `[${errJson.error.code}] ` : ''}${errJson.error.message}`;
      }
    } catch {
      // non-JSON error body; keep the HTTP status text
    }
    throw new GroqHttpError(response.status, detail);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  return data.choices?.[0]?.message?.content ?? '';
}

function extractHttpStatus(error: unknown, safeMsg: string): number | undefined {
  if (typeof error === 'object' && error !== null) {
    const rawStatus = (error as { status?: unknown; statusCode?: unknown }).status
      ?? (error as { statusCode?: unknown }).statusCode;
    if (typeof rawStatus === 'number' && Number.isFinite(rawStatus)) {
      return rawStatus;
    }
  }
  const codeMatch = /"code"\s*:\s*(\d{3})/.exec(safeMsg);
  if (codeMatch) {
    return Number(codeMatch[1]);
  }
  return undefined;
}

function isDailyQuotaExhausted(rawMsg: string): boolean {
  const lower = rawMsg.toLowerCase();
  // Groq reports daily caps as "... on requests per day (RPD)" / "... on tokens per day (TPD)".
  return lower.includes('per day') || lower.includes('(rpd)') || lower.includes('(tpd)');
}

function mapGroqError(
  error: unknown,
  callerSignal?: AbortSignal
): { mapped: AgentWorkflowError; status?: number; safeMsg: string; dailyQuotaExhausted?: boolean } {
  if (error instanceof AgentWorkflowError) {
    return { mapped: error, safeMsg: error.message };
  }
  const rawMsg = error instanceof Error ? error.message : String(error);
  const dailyQuotaExhausted = isDailyQuotaExhausted(rawMsg);
  const safeMsg = rawMsg
    .replace(/gsk_[0-9A-Za-z]{20,}/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
  const status = extractHttpStatus(error, safeMsg);
  const lower = safeMsg.toLowerCase();

  if (
    !callerSignal?.aborted &&
    ((error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) ||
      lower.includes('operation was aborted') ||
      lower.includes('timed out'))
  ) {
    return {
      status: 504,
      safeMsg,
      mapped: new AgentWorkflowError(
        'GROQ_TIMEOUT',
        'The Groq AI request timed out while waiting for a response. Retrying automatically...',
        true
      ),
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('invalid_api_key') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied')
  ) {
    return {
      status,
      safeMsg,
      mapped: new AgentWorkflowError(
        'GROQ_AUTH_ERROR',
        'The Groq API key was rejected or lacks permission. Please verify GROQ_API_KEY on the server.',
        false
      ),
    };
  }
  if (status === 429 || lower.includes('rate_limit_exceeded') || lower.includes('rate limit')) {
    return {
      status: status ?? 429,
      safeMsg,
      dailyQuotaExhausted,
      mapped: new AgentWorkflowError(
        'GROQ_RATE_LIMIT',
        'The Groq AI service has temporarily reached its rate or quota limit across available models. Please wait 30–60 seconds and try your search again.',
        true
      ),
    };
  }
  if (
    status === 404 ||
    lower.includes('model_not_found') ||
    lower.includes('model_decommissioned') ||
    lower.includes('has been decommissioned') ||
    lower.includes('does not exist')
  ) {
    return {
      status: status ?? 404,
      safeMsg,
      mapped: new AgentWorkflowError(
        'GROQ_MODEL_ERROR',
        'The configured Groq model is unavailable or unsupported. Please check the GROQ_*_MODEL settings on the server.',
        true
      ),
    };
  }
  if (lower.includes('json_validate_failed') || lower.includes('failed to generate json')) {
    return {
      status: status ?? 400,
      safeMsg,
      mapped: new AgentWorkflowError(
        'GROQ_INVALID_JSON',
        'The AI model returned a malformed structured response.',
        true
      ),
    };
  }
  if (
    status === 503 ||
    (status !== undefined && status >= 500 && status < 600) ||
    lower.includes('over capacity') ||
    lower.includes('service unavailable') ||
    lower.includes('internal error')
  ) {
    return {
      status: status ?? 503,
      safeMsg,
      mapped: new AgentWorkflowError(
        'GROQ_SERVICE_BUSY',
        'The Groq AI service is temporarily experiencing high demand across primary and fallback models. All automatic retries were exhausted—please wait a few moments and try again.',
        true
      ),
    };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset')
  ) {
    return {
      status,
      safeMsg,
      mapped: new AgentWorkflowError(
        'GROQ_NETWORK_ERROR',
        'Unable to reach the Groq AI service over the network. Please check connectivity and try again.',
        true
      ),
    };
  }
  return {
    status,
    safeMsg,
    mapped: new AgentWorkflowError(
      'GROQ_UNAVAILABLE',
      'The Groq analysis service encountered an unexpected error after retrying. Please try your search again.',
      true
    ),
  };
}

interface ModelCandidate {
  model: string;
  reasoningEffort?: 'low';
}

const MAX_RETRIES_PER_MODEL = 3;
const MODEL_COOLDOWN_MS = 90_000;
const DAILY_QUOTA_COOLDOWN_MS = 15 * 60_000;
const modelCooldownUntil = new Map<string, number>();

function toModelCandidate(modelName: string): ModelCandidate {
  const model = modelName.trim();
  // gpt-oss models on Groq are reasoning models; keep reasoning short to save tokens and latency.
  return model.startsWith('openai/gpt-oss') ? { model, reasoningEffort: 'low' } : { model };
}

function getConfiguredModelCandidates(): ModelCandidate[] {
  const primary = (process.env.GROQ_PRIMARY_MODEL ?? '').trim() || 'llama-3.3-70b-versatile';
  const fallback = (process.env.GROQ_FALLBACK_MODEL ?? '').trim() || 'openai/gpt-oss-20b';
  const secondaryFallback =
    (process.env.GROQ_SECONDARY_FALLBACK_MODEL ?? '').trim() || 'llama-3.1-8b-instant';

  const uniqueNames = Array.from(new Set([primary, fallback, secondaryFallback].filter(Boolean)));

  const now = Date.now();
  const healthy: string[] = [];
  const coolingDown: string[] = [];

  for (const name of uniqueNames) {
    const until = modelCooldownUntil.get(name);
    if (until && until > now) {
      coolingDown.push(name);
    } else {
      if (until) modelCooldownUntil.delete(name);
      healthy.push(name);
    }
  }

  return [...healthy, ...coolingDown].map(toModelCandidate);
}

function createAttemptSignal(timeoutMs: number, parentSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal;
}

function computeExponentialBackoffMs(retryNumber: number): number {
  // retryNumber 1 -> ~1s, 2 -> ~2s, 3 -> ~4s with jitter
  const baseMs = 1000 * Math.pow(2, retryNumber - 1);
  const jitterMs = Math.floor(Math.random() * 350);
  return baseMs + jitterMs;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new AgentWorkflowError('REQUEST_ABORTED', 'The research request was cancelled.', true));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AgentWorkflowError('REQUEST_ABORTED', 'The research request was cancelled.', true));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseModelJson<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new AgentWorkflowError(
      'GROQ_EMPTY_RESPONSE',
      'The AI model returned an empty response.',
      true
    );
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    throw new AgentWorkflowError(
      'GROQ_INVALID_JSON',
      'The AI model returned a malformed structured response.',
      true
    );
  }
}

async function withGroqRetry<T>(
  stageName: string,
  fn: (candidate: ModelCandidate, attemptSignal: AbortSignal) => Promise<T>,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    onRetry?: (
      attemptNumber: number,
      totalAttempts: number,
      model: string,
      delayMs: number,
      status?: number,
      code?: string
    ) => void;
    onFallback?: (fromModel: string, toModel: string) => void;
  } = {}
): Promise<T> {
  const candidates = getConfiguredModelCandidates();
  const timeoutMs = options.timeoutMs ?? 18_000;
  let lastError: AgentWorkflowError | undefined;
  let lastTransientNonQuotaError: AgentWorkflowError | undefined;

  for (let mIdx = 0; mIdx < candidates.length; mIdx++) {
    const candidate = candidates[mIdx];
    const totalAttempts = MAX_RETRIES_PER_MODEL + 1;

    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      if (options.signal?.aborted) {
        throw new AgentWorkflowError('REQUEST_ABORTED', 'The research request was cancelled.', true);
      }

      try {
        const attemptSignal = createAttemptSignal(timeoutMs, options.signal);
        const result = await fn(candidate, attemptSignal);
        modelCooldownUntil.delete(candidate.model);
        return result;
      } catch (err) {
        const { mapped, status, safeMsg, dailyQuotaExhausted } = mapGroqError(err, options.signal);
        lastError = mapped;
        if (!dailyQuotaExhausted && mapped.code !== 'GROQ_MODEL_ERROR') {
          lastTransientNonQuotaError = mapped;
        }

        // Fatal auth errors must not be retried
        if (mapped.code === 'GROQ_AUTH_ERROR' || mapped.code === 'REQUEST_ABORTED') {
          console.error(
            `[ResearchAgent] Fatal Groq error | stage=${stageName} | model=${candidate.model} | status=${status ?? 'unknown'} | code=${mapped.code} | detail=${safeMsg}`
          );
          throw mapped;
        }

        // If model is not found (404), fall back immediately to next configured model
        if (mapped.code === 'GROQ_MODEL_ERROR') {
          console.error(
            `[ResearchAgent] Unavailable Groq model | stage=${stageName} | model=${candidate.model} | status=${status ?? 'unknown'} | code=${mapped.code} | detail=${safeMsg}`
          );
          modelCooldownUntil.set(candidate.model, Date.now() + DAILY_QUOTA_COOLDOWN_MS);
          break;
        }

        // If the model hit its daily free-tier request cap, skip retrying it against a daily wall
        if (dailyQuotaExhausted) {
          console.log(
            `[ResearchAgent] Daily quota reached for model=${candidate.model} on stage=${stageName} | status=${status ?? 429}; skipping retries`
          );
          modelCooldownUntil.set(candidate.model, Date.now() + DAILY_QUOTA_COOLDOWN_MS);
          break;
        }

        const isRetryable =
          mapped.code === 'GROQ_SERVICE_BUSY' ||
          mapped.code === 'GROQ_RATE_LIMIT' ||
          mapped.code === 'GROQ_TIMEOUT' ||
          mapped.code === 'GROQ_NETWORK_ERROR' ||
          mapped.code === 'GROQ_EMPTY_RESPONSE' ||
          mapped.code === 'GROQ_INVALID_JSON';

        if (!isRetryable) {
          console.error(
            `[ResearchAgent] Non-retryable Groq error | stage=${stageName} | model=${candidate.model} | status=${status ?? 'unknown'} | code=${mapped.code} | detail=${safeMsg}`
          );
          throw mapped;
        }

        if (attempt < totalAttempts) {
          const delayMs = computeExponentialBackoffMs(attempt);
          console.log(
            `[ResearchAgent] Temporary Groq error, retrying | stage=${stageName} | model=${candidate.model} | attempt=${attempt}/${totalAttempts} | status=${status ?? 'unknown'} | code=${mapped.code} | delayMs=${delayMs}`
          );
          options.onRetry?.(
            attempt,
            MAX_RETRIES_PER_MODEL,
            candidate.model,
            delayMs,
            status,
            mapped.code
          );
          await sleepWithSignal(delayMs, options.signal);
          continue;
        }

        console.error(
          `[ResearchAgent] Groq retries exhausted | stage=${stageName} | model=${candidate.model} | attempts=${totalAttempts} | status=${status ?? 'unknown'} | code=${mapped.code} | detail=${safeMsg}`
        );
        modelCooldownUntil.set(candidate.model, Date.now() + MODEL_COOLDOWN_MS);
      }
    }

    if (mIdx < candidates.length - 1) {
      const nextCandidate = candidates[mIdx + 1];
      console.log(
        `[ResearchAgent] Switching from model=${candidate.model} to model=${nextCandidate.model} on stage=${stageName}`
      );
      options.onFallback?.(candidate.model, nextCandidate.model);
    }
  }

  throw (
    lastTransientNonQuotaError ??
    lastError ??
    new AgentWorkflowError(
      'GROQ_UNAVAILABLE',
      'All configured Groq AI models failed after automatic retries. Please wait a moment and try again.',
      true
    )
  );
}

function tokenizeForSimilarity(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3);
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function deduplicateAndCollectCandidates(rawItems: TavilySearchResultItem[]): CandidateSource[] {
  const sorted = [...rawItems].sort((a, b) => b.score - a.score);
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const keptTokenSets: Set<string>[] = [];
  const candidates: CandidateSource[] = [];

  for (const item of sorted) {
    const urlInfo = sanitizePublicHttpUrl(item.url);
    if (!urlInfo) continue;
    if (seenUrls.has(urlInfo.dedupeKey)) continue;

    const normalizedTitle = item.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalizedTitle && seenTitles.has(normalizedTitle)) continue;

    const cleanContent = item.content.replace(/\s+/g, ' ').trim();
    if (cleanContent.length < 40) continue;

    const tokens = tokenizeForSimilarity(`${item.title} ${cleanContent.slice(0, 350)}`);
    const isNearDuplicate = keptTokenSets.some((prev) => jaccardSimilarity(prev, tokens) > 0.78);
    if (isNearDuplicate) continue;

    seenUrls.add(urlInfo.dedupeKey);
    if (normalizedTitle) seenTitles.add(normalizedTitle);
    keptTokenSets.push(tokens);

    candidates.push({
      candidateIndex: candidates.length,
      title: item.title,
      websiteName: urlInfo.websiteName,
      url: urlInfo.cleanUrl,
      dedupeKey: urlInfo.dedupeKey,
      content: cleanContent.slice(0, 1100),
      score: item.score,
      publishedDate: item.publishedDate,
    });

    if (candidates.length >= 8) break;
  }

  return candidates;
}

const STOP_WORDS = new Set([
  'what', 'when', 'where', 'which', 'while', 'whose', 'with', 'from', 'that', 'this',
  'these', 'those', 'their', 'there', 'they', 'them', 'then', 'than', 'about', 'into',
  'have', 'has', 'had', 'were', 'been', 'being', 'does', 'doing', 'done', 'will',
  'would', 'could', 'should', 'between', 'among', 'more', 'most', 'some', 'such',
  'also', 'very', 'main', 'major', 'primary', 'different', 'differences', 'compare',
  'work', 'works', 'using', 'used',
]);

function extractQueryTerms(query: string, subQueries: string[]): string[] {
  const combined = `${query} ${subQueries.join(' ')}`.toLowerCase();
  const rawWords = combined.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
  const terms = new Set<string>();
  for (const w of rawWords) {
    if (w.length >= 4 && !STOP_WORDS.has(w)) {
      terms.add(w);
    }
  }
  return Array.from(terms);
}

function selectRelevantSources(
  candidates: CandidateSource[],
  query: string,
  subQueries: string[]
): CandidateSource[] {
  const queryTerms = extractQueryTerms(query, subQueries);

  const scored = candidates.map((c) => {
    const haystack = `${c.title} ${c.content}`.toLowerCase();
    let matchedTerms = 0;
    for (const term of queryTerms) {
      if (haystack.includes(term)) matchedTerms++;
    }
    const termCoverage = queryTerms.length > 0 ? matchedTerms / Math.min(queryTerms.length, 6) : 1;
    const relevanceScore = c.score * 0.65 + Math.min(1, termCoverage) * 0.35;
    return {
      candidate: c,
      matchedTerms,
      relevanceScore,
    };
  });

  scored.sort((a, b) => b.relevanceScore - a.relevanceScore);

  // Filter out clearly off-topic results (very low Tavily score and zero/weak query term match)
  const qualified = scored.filter(
    (entry) => entry.candidate.score >= 0.32 || entry.matchedTerms >= 2
  );
  const pool = qualified.length >= Math.min(3, candidates.length) ? qualified : scored;

  // Prefer domain diversity first, then fill up to 4 top sources
  const selected: CandidateSource[] = [];
  const usedDomains = new Set<string>();

  for (const entry of pool) {
    if (selected.length >= 4) break;
    if (!usedDomains.has(entry.candidate.websiteName)) {
      usedDomains.add(entry.candidate.websiteName);
      selected.push(entry.candidate);
    }
  }

  for (const entry of pool) {
    if (selected.length >= 4) break;
    if (!selected.some((s) => s.candidateIndex === entry.candidate.candidateIndex)) {
      selected.push(entry.candidate);
    }
  }

  return selected;
}

function extractRelevantExcerpt(content: string, queryTerms: string[]): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  const sentences = clean.split(/(?<=[.!?])\s+/).filter((s) => s.length > 25);
  if (sentences.length > 0 && queryTerms.length > 0) {
    const ranked = sentences.map((sentence, idx) => {
      const lower = sentence.toLowerCase();
      let hits = 0;
      for (const term of queryTerms) {
        if (lower.includes(term)) hits++;
      }
      return { sentence, hits, idx };
    });
    ranked.sort((a, b) => b.hits - a.hits || a.idx - b.idx);
    const chosen = ranked
      .slice(0, 2)
      .sort((a, b) => a.idx - b.idx)
      .map((r) => r.sentence)
      .join(' ');
    if (chosen.length >= 40) {
      return chosen.slice(0, 320);
    }
  }
  if (clean.length <= 260) return clean;
  const cut = clean.slice(0, 260);
  const lastPeriod = cut.lastIndexOf('.');
  return lastPeriod > 100 ? cut.slice(0, lastPeriod + 1) : `${cut.trim()}...`;
}

function sanitizeCitations(text: string, maxSourceIndex: number): string {
  return text.replace(/\[(\d+)\]/g, (match, numStr) => {
    const idx = Number(numStr);
    if (Number.isInteger(idx) && idx >= 1 && idx <= maxSourceIndex) {
      return `[${idx}]`;
    }
    return '';
  });
}

function extractCitedIndices(report: ResearchReport, maxIndex: number): Set<number> {
  const texts = [
    report.executiveSummary,
    ...report.sections.flatMap((s) => [s.summary, ...s.bullets]),
    ...report.keyTakeaways,
    report.limitationsNote ?? '',
  ];
  const cited = new Set<number>();
  for (const t of texts) {
    const matches = t.matchAll(/\[(\d+)\]/g);
    for (const m of matches) {
      const num = Number(m[1]);
      if (num >= 1 && num <= maxIndex) cited.add(num);
    }
  }
  return cited;
}

export async function runResearchAgent(
  rawQuery: string,
  emit: (event: ResearchStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const query = rawQuery.trim();
  const apiKey = getGroqApiKey();

  // Stage 1: Understanding query & Stage 2: Planning search
  emit({
    type: 'stage',
    stage: 'understanding',
    status: 'active',
    detail: 'Analyzing question intent and identifying key research concepts...',
  });

  const planInstruction =
    'You are an academic research query planner. Understand the user research question, summarize the core research intent in 1 clear sentence, assess whether it is "focused" or "multi-faceted", and decompose it into 2 to 4 distinct, concrete web search queries (each under 14 words) designed to retrieve authoritative, factual, multi-perspective sources. Do not include operators like site: unless explicitly asked. Respond with a JSON object only, in exactly this shape: {"intentSummary": string, "complexity": "focused" | "multi-faceted", "subQueries": [string, ...]} with 2 to 4 entries in subQueries.';

  const plan = await withGroqRetry<ResearchPlan>(
    'understanding',
    async ({ model, reasoningEffort }, attemptSignal) => {
      const content = await groqChatJson({
        apiKey,
        model,
        system: planInstruction,
        user: `Research question: "${query}"`,
        maxTokens: 1024,
        temperature: 0.2,
        reasoningEffort,
        signal: attemptSignal,
      });

      const parsed = parseModelJson<Partial<ResearchPlan>>(content);
      const rawSubs = Array.isArray(parsed.subQueries)
        ? parsed.subQueries.map((q) => String(q).trim()).filter((q) => q.length >= 3)
        : [];
      const uniqueSubs = Array.from(new Set(rawSubs)).slice(0, 4);
      if (uniqueSubs.length === 0) {
        uniqueSubs.push(query);
      }

      return {
        intentSummary:
          typeof parsed.intentSummary === 'string' && parsed.intentSummary.trim()
            ? parsed.intentSummary.trim()
            : `Researching: ${query}`,
        complexity: parsed.complexity === 'multi-faceted' ? 'multi-faceted' : 'focused',
        subQueries: uniqueSubs,
      };
    },
    {
      signal,
      onRetry: (retryNum, maxRetries, model, _delayMs, status, code) => {
        emit({
          type: 'stage',
          stage: 'understanding',
          status: 'active',
          detail: `Temporary service demand on ${model} (${status ?? code ?? 'busy'}) — retrying automatically (${retryNum}/${maxRetries})...`,
        });
      },
      onFallback: (_fromModel, toModel) => {
        emit({
          type: 'stage',
          stage: 'understanding',
          status: 'active',
          detail: `Switching to fallback model ${toModel}...`,
        });
      },
    }
  );

  emit({
    type: 'stage',
    stage: 'understanding',
    status: 'completed',
    detail: plan.intentSummary,
  });

  emit({
    type: 'stage',
    stage: 'planning',
    status: 'active',
    detail: 'Decomposing research scope into targeted search queries...',
  });

  emit({ type: 'plan', plan });

  emit({
    type: 'stage',
    stage: 'planning',
    status: 'completed',
    detail: `Planned ${plan.subQueries.length} targeted web search ${plan.subQueries.length === 1 ? 'query' : 'queries'}`,
  });

  // Stage 3: Searching web via Tavily
  emit({
    type: 'stage',
    stage: 'searching',
    status: 'active',
    detail: `Searching live web sources across ${plan.subQueries.length} queries...`,
  });

  const allRawResults: TavilySearchResultItem[] = [];
  let queriesExecuted = 0;

  for (let i = 0; i < plan.subQueries.length; i++) {
    const subQuery = plan.subQueries[i];
    emit({
      type: 'search_progress',
      completedQueries: i,
      totalQueries: plan.subQueries.length,
      currentQuery: subQuery,
      rawHitsSoFar: allRawResults.length,
    });

    const hits = await searchTavily(subQuery, {
      maxResults: 5,
      searchDepth: 'advanced',
      signal,
    });
    allRawResults.push(...hits);
    queriesExecuted++;

    emit({
      type: 'search_progress',
      completedQueries: i + 1,
      totalQueries: plan.subQueries.length,
      currentQuery: subQuery,
      rawHitsSoFar: allRawResults.length,
    });
  }

  // Ensure at least 3 unique sources are attempted when initial queries return sparse results
  let candidates = deduplicateAndCollectCandidates(allRawResults);
  if (candidates.length < 3) {
    const fallbackHits = await searchTavily(query, {
      maxResults: 6,
      searchDepth: 'basic',
      signal,
    });
    allRawResults.push(...fallbackHits);
    queriesExecuted++;
    candidates = deduplicateAndCollectCandidates(allRawResults);
  }

  if (candidates.length === 0) {
    emit({
      type: 'stage',
      stage: 'searching',
      status: 'error',
      detail: 'No relevant web sources were returned for this query.',
    });
    throw new AgentWorkflowError(
      'NO_SOURCES_FOUND',
      'No relevant web sources were found for your question. Try rephrasing with clearer or slightly broader keywords.',
      true
    );
  }

  emit({
    type: 'stage',
    stage: 'searching',
    status: 'completed',
    detail: `Executed ${queriesExecuted} web queries · ${allRawResults.length} raw results retrieved`,
  });

  // Stage 4: Collecting sources
  emit({
    type: 'stage',
    stage: 'collecting',
    status: 'active',
    detail: 'Deduplicating URLs and organizing unique candidate sources...',
  });

  emit({
    type: 'sources_preview',
    rawCount: allRawResults.length,
    uniqueCount: candidates.length,
  });

  emit({
    type: 'stage',
    stage: 'collecting',
    status: 'completed',
    detail: `Collected ${candidates.length} unique candidate sources from ${allRawResults.length} raw hits`,
  });

  // Stage 5: Analyzing information (filter irrelevant & promote diverse high-relevance sources)
  emit({
    type: 'stage',
    stage: 'analyzing',
    status: 'active',
    detail: 'Filtering irrelevant results and ranking non-redundant evidence...',
  });

  const retainedCandidates = selectRelevantSources(candidates, query, plan.subQueries);

  if (retainedCandidates.length === 0) {
    emit({
      type: 'stage',
      stage: 'analyzing',
      status: 'error',
      detail: 'None of the retrieved pages contained relevant evidence.',
    });
    throw new AgentWorkflowError(
      'NO_RELEVANT_SOURCES',
      'Web search returned pages, but none contained reliable information directly answering your question. Please try refining your query.',
      true
    );
  }

  const removedCount = Math.max(0, candidates.length - retainedCandidates.length);
  emit({
    type: 'stage',
    stage: 'analyzing',
    status: 'completed',
    detail: `Selected ${retainedCandidates.length} relevant sources · Filtered ${removedCount} redundant or lower-relevance hits`,
  });

  // Stage 6: Generating final answer
  emit({
    type: 'stage',
    stage: 'generating',
    status: 'active',
    detail: 'Synthesizing structured research answer with inline citations...',
  });

  const queryTerms = extractQueryTerms(query, plan.subQueries);
  const verifiedSources: VerifiedSource[] = retainedCandidates.map((candidate, idx) => ({
    index: idx + 1,
    title: candidate.title,
    websiteName: candidate.websiteName,
    url: candidate.url,
    relevantInfo: extractRelevantExcerpt(candidate.content, queryTerms),
    publishedDate: candidate.publishedDate,
  }));

  const evidencePayload = retainedCandidates.map((c, idx) => ({
    citationNumber: idx + 1,
    title: c.title,
    websiteName: c.websiteName,
    excerpt: c.content.slice(0, 380),
  }));

  const reportInstruction = `You are an academic AI Research Assistant. Synthesize a concise, well-structured JSON report answering the question STRICTLY using the ${evidencePayload.length} sources (1..${evidencePayload.length}). Cite facts inline using [1]..[${evidencePayload.length}]. Never invent sources or citation numbers.
Return valid JSON matching: {"title": string, "executiveSummary": string (2-3 sentences), "sections": [{"heading": string, "summary": string (1 sentence), "bullets": [string, ...]}] (2-3 sections, 2-3 bullets each), "keyTakeaways": [string, ...] (3 bullets), "limitationsNote": string}.`;

  const rawReport = await withGroqRetry<ResearchReport>(
    'generating',
    async ({ model, reasoningEffort }, attemptSignal) => {
      const content = await groqChatJson({
        apiKey,
        model,
        system: reportInstruction,
        user: `Question: "${query}"\nSources:\n${JSON.stringify(evidencePayload)}`,
        maxTokens: 3072,
        temperature: 0.3,
        reasoningEffort,
        signal: attemptSignal,
      });

      const parsed = parseModelJson<Partial<ResearchReport>>(content);
      const maxIdx = verifiedSources.length;

      const cleanSections = Array.isArray(parsed.sections)
        ? parsed.sections
            .filter((sec) => sec && typeof sec.heading === 'string' && sec.heading.trim().length > 0)
            .map((sec) => ({
              heading: sec.heading.trim(),
              summary: sanitizeCitations(String(sec.summary ?? '').trim(), maxIdx),
              bullets: Array.isArray(sec.bullets)
                ? sec.bullets
                    .map((b) => sanitizeCitations(String(b).trim(), maxIdx))
                    .filter((b) => b.length > 0)
                : [],
            }))
        : [];

      const cleanTakeaways = Array.isArray(parsed.keyTakeaways)
        ? parsed.keyTakeaways
            .map((t) => sanitizeCitations(String(t).trim(), maxIdx))
            .filter((t) => t.length > 0)
        : [];

      return {
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : query,
        executiveSummary: sanitizeCitations(String(parsed.executiveSummary ?? '').trim(), maxIdx),
        sections: cleanSections,
        keyTakeaways: cleanTakeaways,
        limitationsNote: parsed.limitationsNote
          ? sanitizeCitations(String(parsed.limitationsNote).trim(), maxIdx)
          : undefined,
      };
    },
    {
      signal,
      timeoutMs: 32_000,
      onRetry: (retryNum, maxRetries, model, _delayMs, status, code) => {
        emit({
          type: 'stage',
          stage: 'generating',
          status: 'active',
          detail: `Temporary service demand on ${model} (${status ?? code ?? 'busy'}) — retrying report synthesis (${retryNum}/${maxRetries})...`,
        });
      },
      onFallback: (_fromModel, toModel) => {
        emit({
          type: 'stage',
          stage: 'generating',
          status: 'active',
          detail: `Switching report synthesis to fallback model ${toModel}...`,
        });
      },
    }
  );

  const citedSet = extractCitedIndices(rawReport, verifiedSources.length);
  const sourcesCited = citedSet.size > 0 ? citedSet.size : verifiedSources.length;

  emit({
    type: 'stage',
    stage: 'generating',
    status: 'completed',
    detail: `Generated report citing ${sourcesCited} verified ${sourcesCited === 1 ? 'source' : 'sources'}`,
  });

  const session: ResearchSession = {
    id: crypto.randomUUID(),
    query,
    createdAt: new Date().toISOString(),
    plan,
    stats: {
      queriesExecuted,
      rawResultsFound: allRawResults.length,
      uniqueSourcesCollected: candidates.length,
      sourcesCited: verifiedSources.length,
    },
    sources: verifiedSources,
    report: rawReport,
  };

  emit({ type: 'result', session });
}
