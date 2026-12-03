/**
 * Starts the Svalin Index robot and the Monitor when GitHub's own timer has not. GitHub skips most
 * hourly runs of a scheduled workflow when it is busy, so the Index could go a day without an edition
 * and a forged grade on NEAR without an alarm. Cloudflare's timer calls this every half hour
 * (wrangler.toml); it asks GitHub when a workflow last started, and starts it only when that is long ago.
 *
 * The token is a fine-grained GitHub token for the robot's repository alone, with "Actions: read and
 * write" and nothing else: it can start and stop runs there, and cannot change code. Without it,
 * nothing happens.
 */
import { callFetch } from "./fetch.js";

const WORKFLOWS_URL = "https://api.github.com/repos/noobshole/svalin-index/actions/workflows";
const MINUTE_MS = 60 * 1000;

/** The workflows this timer looks after, and how long after its last start each one is late. */
export const TIMED_WORKFLOWS = [
  // Long enough that a run GitHub starts itself is left alone, short enough for several editions a day.
  { workflow: "build.yml", lateAfterMs: 240 * MINUTE_MS },
  // Every half hour: vaults trust a new edition of grades an hour after it is put on NEAR, so a forged
  // one has to be seen before that. Under 30 minutes, because no timer is exact.
  { workflow: "monitor.yml", lateAfterMs: 25 * MINUTE_MS },
] as const;

export async function startIfLate(
  token: string,
  { workflow, lateAfterMs }: { workflow: string; lateAfterMs: number },
  now = Date.now(),
  fetchImpl: typeof fetch = callFetch,
) {
  const ask = async (path: string, init: RequestInit = {}) => {
    const response = await fetchImpl(`${WORKFLOWS_URL}/${workflow}${path}`, {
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
  if (age < lateAfterMs) return { started: false, lastStart };

  await ask("/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
  return { started: true, lastStart };
}
