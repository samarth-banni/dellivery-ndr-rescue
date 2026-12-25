import { ndrSchema, pageSchema, type Ndr, type WriteKind } from "./types.ts";

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class TmsError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// A shared instance is used for each API key in this single-process pilot.
export class RateLimiter {
  private calls: number[] = [];
  private readonly limit: number;
  private readonly windowMs: number;
  constructor(limit = 28, windowMs = 60000) {
    this.limit = limit;
    this.windowMs = windowMs;
  }
  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.calls = this.calls.filter(time => now - time < this.windowMs);
      if (this.calls.length < this.limit) {
        this.calls.push(now);
        return;
      }
      await sleep(Math.max(1, this.windowMs - (now - this.calls[0])));
    }
  }
}

type Options = {
  fetcher?: typeof fetch;
  limiter?: Pick<RateLimiter, "acquire">;
  pause?: (ms: number) => Promise<void>;
  maxAttempts?: number;
};
const limiters = new Map<string, RateLimiter>();
function limiterFor(key: string) {
  let limiter = limiters.get(key);
  if (!limiter) {
    limiter = new RateLimiter();
    limiters.set(key, limiter);
  }
  return limiter;
}

export class TmsClient {
  private readonly base: string;
  private readonly key: string;
  private readonly fetcher: typeof fetch;
  private readonly limiter: Pick<RateLimiter, "acquire">;
  private readonly pause: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  constructor(base: string, key: string, options: Options = {}) {
    if (!key) throw new Error("TMS API key is required");
    this.base = base;
    this.key = key;
    this.fetcher = options.fetcher ?? fetch;
    this.limiter = options.limiter ?? limiterFor(key);
    this.pause = options.pause ?? sleep;
    this.maxAttempts = options.maxAttempts ?? 5;
  }

  private async request(path: string, body?: unknown, idempotencyKey?: string): Promise<unknown> {
    if (body !== undefined && !idempotencyKey) throw new Error("Writes require an idempotency key");
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      await this.limiter.acquire();
      let retryAfter = 0;
      try {
        const response = await this.fetcher(new URL(path, this.base), {
          method: body === undefined ? "GET" : "POST",
          headers: {
            Authorization: `Bearer ${this.key}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey! })
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(15000)
        });
        if (response.ok) {
          const text = await response.text();
          const data = text ? JSON.parse(text) : {};
          if (data?.error || data?.success === false) throw new TmsError(response.status, "TMS reported an unsuccessful operation");
          return data;
        }
        if (response.status !== 429 && response.status < 500) {
          throw new TmsError(response.status, `TMS returned HTTP ${response.status}`);
        }
        const header = response.headers.get("retry-after");
        if (header) {
          const seconds = Number(header);
          retryAfter = Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.max(0, Date.parse(header) - Date.now()) || 0;
        }
        throw new TmsError(response.status, `TMS returned HTTP ${response.status}`);
      } catch (error) {
        if (error instanceof TmsError && error.status !== 429 && error.status < 500) throw error;
        if (attempt + 1 === this.maxAttempts) throw error;
        const backoff = Math.min(10000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
        await this.pause(Math.max(retryAfter, backoff));
      }
    }
    throw new Error("TMS retry limit reached");
  }

  async page(page = 1) {
    return pageSchema.parse(await this.request(`/v1/ndr?status=open&page=${page}&per_page=50`));
  }

  async findNdr(awb: string): Promise<Ndr | null> {
    const result = pageSchema.parse(await this.request(`/v1/ndr?awb=${encodeURIComponent(awb)}&page=1&per_page=50`));
    return result.data.filter(ndr => ndr.awb === awb).sort((a, b) =>
      b.attempt_no - a.attempt_no || Date.parse(b.attempted_at) - Date.parse(a.attempted_at))[0] ?? null;
  }

  async shipment(awb: string): Promise<unknown> {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}`);
  }

  async pincode(pin: string): Promise<unknown> {
    if (!/^\d{6}$/.test(pin)) throw new Error("Pincode must have six digits");
    return this.request(`/v1/pincodes/${pin}`);
  }

  async writeVerified(awb: string, kind: WriteKind, payload: Record<string, unknown>, key: string) {
    await this.write(awb, kind, payload, key);
    let observed;
    try {
      observed = await this.shipment(awb) as {
        awb?: string; next_attempt?: Record<string, unknown>; address?: Record<string, unknown>;
        payment_mode?: string; status?: string; opted_out?: boolean;
      };
    } catch {
      throw new Error("TMS write acknowledged; shipment read-back unavailable");
    }
    let matches = false;
    switch (kind) {
      case "reattempt":
        matches = observed?.next_attempt?.date === payload.date && observed?.next_attempt?.slot === payload.slot;
        break;
      case "address":
        matches = Object.entries(payload).every(([field, value]) => observed?.address?.[field] === value);
        break;
      case "payment-mode": matches = ["prepaid_pending", "prepaid"].includes(observed?.payment_mode?.toLowerCase() ?? ""); break;
      case "rto": matches = /^(?:rto(?:_.*)?|returned)$/i.test(observed?.status ?? ""); break;
      case "opt-out": matches = observed?.opted_out === true; break;
    }
    if (!matches || (observed.awb !== undefined && observed.awb !== awb))
      throw new Error("Acknowledged TMS change could not be verified");
  }

  async write(awb: string, kind: WriteKind, payload: Record<string, unknown>, key: string): Promise<unknown> {
    try {
      return await this.request(`/v1/shipments/${encodeURIComponent(awb)}/${kind}`, payload, key);
    } catch (error) {
      if (!(error instanceof TmsError) || error.status !== 409) throw error;
      const shipment = await this.shipment(awb) as { timeline?: { idempotency_key?: string; status?: string }[] };
      const confirmed = shipment?.timeline?.some(entry =>
        entry?.idempotency_key === key && entry.status === "confirmed");
      if (confirmed) return shipment;
      throw error;
    }
  }
}
