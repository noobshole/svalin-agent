/**
 * Starts the Svalin Index robot when GitHub's own timer has not. GitHub skips most hourly runs of a
 * scheduled workflow when it is busy, so the Index could go a day without an edition. Cloudflare's
 * timer calls this every hour (wrangler.toml); it asks GitHub when the robot last started, and starts
 * it only when that is long ago.
 *
 * The token is a fine-grained GitHub token for the robot's repository alone, with "Actions: read and
 * write" and nothing else: it can start and stop runs there, and cannot change code. Without it,
 * nothing happens.
 */
import { callFetch } from "./fetch.js";

const WORKFLOW_URL = "https://api.github.com/repos/noobshole/svalin-index/actions/workflows/build.yml";
/** Long enough that a run GitHub starts itself is left alone, short enough for several editions a day. */
export const START_AFTER_MS = 4 * 60 * 60 * 1000;

export async function startIndexIfLate(token: string, now = Date.now(), fetchImpl: typeof fetch = callFetch) {
  const ask = async (path: string, init: RequestInit = {}) => {
    const response = await fetchImpl(`${WORKFLOW_URL}${path}`, {
      ...init,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "svalin-api",
        "x-github-api-version": "2022-11-28",
      },
      // Workers have no "error" mode; a redirect is not ok, so it throws below.
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${init.method ?? "GET"} ${path.split("?")[0]}`);
    return response;
  };

  const answer = await ask("/runs?per_page=1");
  const { workflow_runs: runs } = (await answer.json()) as { workflow_runs?: { created_at: string }[] };
  if (!Array.isArray(runs)) throw new Error("GitHub's list of runs could not be read");
  const lastStart = runs[0]?.created_at ?? null;
  const age = lastStart === null ? Infinity : now - Date.parse(lastStart);
  if (Number.isNaN(age)) throw new Error("GitHub's last run has no readable date");
  if (age < START_AFTER_MS) return { started: false, lastStart };

  await ask("/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
  return { started: true, lastStart };
}
