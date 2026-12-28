import { ApiError } from "./errors.js";

/**
 * The global fetch, called as a plain function. Stored as a class field and called as
 * `this.fetchImpl(...)`, the global fetch throws "Illegal invocation" on Cloudflare Workers.
 */
export const callFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * Spreads calls to one provider so that no more than `perSecond` start in a second, and no more than
 * `heavyPerSecond` of the heavy kind, such as pool searches. A light call takes any gap the heavy ones
 * leave. Only times are shared between requests, never a promise: on Cloudflare Workers one request must
 * not wait on another's I/O.
 */
export class Pace {
  /** Starts already given out, the earliest first. */
  private starts: { at: number; heavy: boolean }[] = [];
  private restUntil = 0;

  constructor(
    private readonly perSecond: number,
    private readonly heavyPerSecond = perSecond,
  ) {}

  async turn(heavy = false): Promise<void> {
    do {
      const now = Date.now();
      const at = this.reserve(Math.max(now, this.restUntil), heavy);
      if (at > now) await new Promise((resume) => setTimeout(resume, at - now));
    } while (Date.now() < this.restUntil);
  }

  /** The first moment from `from` on that is far enough from every start already given out. */
  private reserve(from: number, heavy: boolean): number {
    const apart = (other: { heavy: boolean }) => 1_000 / (heavy && other.heavy ? this.heavyPerSecond : this.perSecond);
    this.starts = this.starts.filter((start) => start.at + 1_000 / this.heavyPerSecond > from);
    let at = from;
    for (const start of this.starts) if (Math.abs(at - start.at) < apart(start)) at = start.at + apart(start);
    const place = this.starts.findIndex((start) => start.at > at);
    this.starts.splice(place < 0 ? this.starts.length : place, 0, { at, heavy });
    return at;
  }

  /** Starts nothing for `ms`, calls already in line included. */
  rest(ms: number): void {
    this.restUntil = Math.max(this.restUntil, Date.now() + ms);
  }
}

const LOOK_AGAIN_MS = 200;

/**
 * Lets `size` jobs run at once, so in a crowd some are answered soon rather than all of them late. The
 * others wait up to `waitMs` for a place and are then asked to come back. A place also frees itself after
 * `heldMs`: Cloudflare Workers can drop a request, with the code that would have freed it, when its visitor leaves.
 */
export class Places {
  private readonly taken = new Set<{ until: number }>();

  constructor(
    private readonly size: number,
    private readonly waitMs: number,
    private readonly heldMs = 30_000,
  ) {}

  async run<T>(job: () => Promise<T>): Promise<T> {
    for (let waited = 0; this.full(); waited += LOOK_AGAIN_MS) {
      if (waited >= this.waitMs) throw new ApiError(503, "busy", "Many tokens are being checked right now. Try again in a few seconds.");
      await new Promise((resume) => setTimeout(resume, LOOK_AGAIN_MS));
    }
    const place = { until: Date.now() + this.heldMs };
    this.taken.add(place);
    try {
      return await job();
    } finally {
      this.taken.delete(place);
    }
  }

  private full(): boolean {
    for (const place of this.taken) if (Date.now() >= place.until) this.taken.delete(place);
    return this.taken.size >= this.size;
  }
}

/** Waits before the second and third try at a published file. */
const RETRY_WAITS_MS = [500, 1_500];

/**
 * A file the Index robot published. GitHub's file host now and then answers 503 for a moment (several
 * times a day from 24 December 2026), so a refusal is tried again before it counts. A host that does
 * not answer in time is not asked again: the caller is waiting too.
 */
export async function fetchPublished(url: string, timeoutMs: number, fetchImpl: typeof fetch = callFetch, waitsMs: readonly number[] = RETRY_WAITS_MS): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const wait = waitsMs[attempt];
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (wait === undefined || (response.status < 500 && response.status !== 429)) return response;
    } catch (error) {
      if (wait === undefined || (error instanceof Error && error.name === "TimeoutError")) throw error;
    }
    await new Promise((resume) => setTimeout(resume, wait));
  }
}
