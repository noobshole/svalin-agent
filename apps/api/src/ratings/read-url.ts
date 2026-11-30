/**
 * Reads a URL for the Index scripts (Node; the API never imports this). A read is tried again when
 * the connection drops, before the answer or part way through it, when it times out, and when the
 * server answers 429 (too many calls) or 5xx (its own fault). The whole body is read inside each
 * try, so a download cut short counts as a failed try instead of failing the run. Any other answer,
 * 404 for one, comes back at once for the caller to judge.
 *
 * On 30 November 2026 Rhea closed the connection 43 KB into its price list, and that run's edition
 * was lost.
 */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type ReadOptions = {
  /** Tries in all. */
  tries?: number;
  /** The wait before the second try. It doubles before each one after. */
  retryMs?: number;
  /** Each try's limit, reading the body included. */
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

/** Statuses that cannot carry a body. */
const NULL_BODY = new Set([101, 204, 205, 304]);

const worthRetrying = (status: number) => status === 429 || status >= 500;

/**
 * The answer, with its body already read in full. Throws when every try failed to get one; returns
 * the last answer when the server kept answering 429 or 5xx.
 */
export async function readUrl(url: string, init: RequestInit = {}, options: ReadOptions = {}): Promise<Response> {
  const { tries = 4, retryMs = 2_000, timeoutMs = 20_000, fetchImpl = fetch } = options;
  let failure: unknown;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, retryMs * 2 ** (attempt - 2)));
    try {
      const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      const body = await response.arrayBuffer();
      if (worthRetrying(response.status) && attempt < tries) {
        failure = `returned ${response.status}`;
        continue;
      }
      const empty = NULL_BODY.has(response.status) || body.byteLength === 0;
      return new Response(empty ? null : body, { status: response.status, statusText: response.statusText });
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(`${new URL(url).host} failed ${tries} times: ${String(failure).slice(0, 120)}`, { cause: failure });
}
