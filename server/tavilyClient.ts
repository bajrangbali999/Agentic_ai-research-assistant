export interface TavilySearchResultItem {
  title: string;
  url: string;
  content: string;
  score: number;
  publishedDate?: string;
}

export class AgentWorkflowError extends Error {
  public readonly code: string;
  public readonly recoverable: boolean;

  constructor(code: string, message: string, recoverable = true) {
    super(message);
    this.name = 'AgentWorkflowError';
    this.code = code;
    this.recoverable = recoverable;
  }
}

interface TavilyApiResponse {
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
    score?: number;
    published_date?: string;
  }>;
  detail?: string | { error?: string };
  error?: string;
}

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
]);

export function sanitizePublicHttpUrl(rawUrl: string): {
  cleanUrl: string;
  dedupeKey: string;
  websiteName: string;
} | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0') {
      return null;
    }

    const cleanUrlObj = new URL(parsed.toString());
    for (const key of [...cleanUrlObj.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        cleanUrlObj.searchParams.delete(key);
      }
    }
    cleanUrlObj.hash = '';

    const websiteName = hostname.replace(/^www\./, '');
    const normalizedPath = cleanUrlObj.pathname.replace(/\/+$/, '') || '';
    const dedupeKey = `${websiteName}${normalizedPath}${cleanUrlObj.search}`.toLowerCase();

    return {
      cleanUrl: cleanUrlObj.toString(),
      dedupeKey,
      websiteName,
    };
  } catch {
    return null;
  }
}

function getTavilyApiKey(): string {
  const key = (process.env.TAVILY_API_KEY ?? '').trim();
  if (!key || key === 'MY_TAVILY_API_KEY') {
    throw new AgentWorkflowError(
      'TAVILY_NOT_CONFIGURED',
      'Web search is currently unavailable because TAVILY_API_KEY is not configured on the server. Please add your Tavily API key in Settings > Secrets.',
      false
    );
  }
  return key;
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

function computeBackoffMs(retryIndex: number): number {
  // Exponential backoff: ~1s, ~2s, ~4s with up to 350ms jitter
  const baseMs = 1000 * Math.pow(2, retryIndex - 1);
  const jitter = Math.floor(Math.random() * 350);
  return baseMs + jitter;
}

export async function searchTavily(
  query: string,
  options: { maxResults?: number; searchDepth?: 'basic' | 'advanced'; signal?: AbortSignal } = {}
): Promise<TavilySearchResultItem[]> {
  const apiKey = getTavilyApiKey();
  const maxResults = options.maxResults ?? 5;
  const searchDepth = options.searchDepth ?? 'advanced';

  const maxRetries = 3;
  const totalAttempts = maxRetries + 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= totalAttempts; attempt++) {
    if (options.signal?.aborted) {
      throw new AgentWorkflowError('REQUEST_ABORTED', 'The research request was cancelled.', true);
    }

    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(), 18000);
    const onParentAbort = () => timeoutController.abort();
    options.signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const response = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query,
          search_depth: searchDepth,
          topic: 'general',
          max_results: maxResults,
          include_answer: false,
          include_raw_content: false,
        }),
        signal: timeoutController.signal,
      });

      if (response.status === 401 || response.status === 403) {
        console.error(`[TavilyClient] Auth error | status=${response.status}`);
        throw new AgentWorkflowError(
          'TAVILY_AUTH_ERROR',
          'The Tavily web search API rejected the server API key. Please verify TAVILY_API_KEY in Settings > Secrets.',
          false
        );
      }

      if (response.status === 429) {
        console.error(`[TavilyClient] Rate limited | status=429 | attempt=${attempt}/${totalAttempts}`);
        if (attempt < totalAttempts) {
          await sleepWithSignal(computeBackoffMs(attempt), options.signal);
          continue;
        }
        throw new AgentWorkflowError(
          'TAVILY_RATE_LIMIT',
          'The web search service is temporarily rate-limited. Please wait a moment and try your research query again.',
          true
        );
      }

      if (response.status >= 500) {
        console.error(`[TavilyClient] Server error | status=${response.status} | attempt=${attempt}/${totalAttempts}`);
        if (attempt < totalAttempts) {
          await sleepWithSignal(computeBackoffMs(attempt), options.signal);
          continue;
        }
        throw new AgentWorkflowError(
          'TAVILY_UNAVAILABLE',
          'The Tavily web search service is temporarily unavailable. Please try again shortly.',
          true
        );
      }

      if (!response.ok) {
        let detailText = `HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as TavilyApiResponse;
          if (typeof errJson.detail === 'string') detailText = errJson.detail;
          else if (errJson.detail?.error) detailText = errJson.detail.error;
          else if (errJson.error) detailText = errJson.error;
        } catch {
          // ignore non-json body
        }
        console.error(`[TavilyClient] Request failed | status=${response.status} | detail=${detailText}`);
        throw new AgentWorkflowError(
          'TAVILY_REQUEST_FAILED',
          `Web search could not be completed (${detailText}). Please try again.`,
          true
        );
      }

      const data = (await response.json()) as TavilyApiResponse;
      const rawResults = Array.isArray(data.results) ? data.results : [];

      return rawResults
        .filter((item) => Boolean(item.url && item.title && item.content))
        .map((item) => ({
          title: String(item.title ?? '').trim(),
          url: String(item.url ?? '').trim(),
          content: String(item.content ?? '').trim(),
          score: typeof item.score === 'number' ? item.score : 0,
          publishedDate: item.published_date ? String(item.published_date).trim() : undefined,
        }));
    } catch (err) {
      if (err instanceof AgentWorkflowError) {
        throw err;
      }
      if (options.signal?.aborted) {
        throw new AgentWorkflowError('REQUEST_ABORTED', 'The research request was cancelled.', true);
      }
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[TavilyClient] Network error | attempt=${attempt}/${totalAttempts} | message=${msg}`);
      if (attempt < totalAttempts) {
        await sleepWithSignal(computeBackoffMs(attempt), options.signal);
        continue;
      }
    } finally {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', onParentAbort);
    }
  }

  const isTimeout = lastError instanceof Error && lastError.name === 'AbortError';
  throw new AgentWorkflowError(
    'SEARCH_NETWORK_ERROR',
    isTimeout
      ? 'The internet search timed out before completing. Please check your connection and try again.'
      : 'Unable to connect to the internet search service. Please verify network availability and try again.',
    true
  );
}
