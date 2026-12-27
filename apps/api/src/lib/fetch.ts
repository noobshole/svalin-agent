/**
 * The global fetch, called as a plain function. Stored as a class field and called as
 * `this.fetchImpl(...)`, the global fetch throws "Illegal invocation" on Cloudflare Workers.
 */
export const callFetch: typeof fetch = (input, init) => fetch(input, init);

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
