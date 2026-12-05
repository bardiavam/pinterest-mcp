export interface RateLimiterOptions {
  /** Minimum delay in ms between request starts */
  minIntervalMs?: number;
  /** Maximum concurrent in-flight requests */
  maxConcurrency?: number;
}

/**
 * Simple concurrency + pacing gate so bulk operations stay fast
 * without hammering Pinterest endpoints and triggering 429s.
 */
export class RateLimiter {
  private readonly minIntervalMs: number;
  private readonly maxConcurrency: number;
  private active = 0;
  private lastStart = 0;
  private queue: Array<() => void> = [];

  constructor(options: RateLimiterOptions = {}) {
    this.minIntervalMs = options.minIntervalMs ?? 200;
    this.maxConcurrency = options.maxConcurrency ?? 4;
  }

  async schedule<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;

    const now = Date.now();
    const waitMs = Math.max(0, this.lastStart + this.minIntervalMs - now);
    this.lastStart = now + waitMs;
    if (waitMs > 0) {
      await sleep(waitMs);
    }
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 600;
  const maxDelayMs = options.maxDelayMs ?? 10_000;
  const shouldRetry =
    options.shouldRetry ??
    ((err: unknown) => {
      if (err && typeof err === "object" && "status" in err) {
        const status = Number((err as { status: unknown }).status);
        return status === 429 || status === 502 || status === 503 || status === 504;
      }
      return err instanceof TypeError; // transient network error
    });

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !shouldRetry(err, attempt)) {
        throw err;
      }
      const jitter = Math.random() * 250;
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt + jitter);
      await sleep(delay);
    }
  }
  throw lastError;
}

/**
 * Run async mapper over items with bounded concurrency while preserving order.
 */
export async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await mapper(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}
