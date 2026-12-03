import { describe, expect, it, vi } from "vitest";

import { START_AFTER_MS, startIndexIfLate } from "../src/lib/index-timer.js";

const NOW = Date.parse("2026-12-03T00:47:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

/** GitHub, with one last run and an answer to the start. Records every request. */
function github(lastStart: string | null, { list = 200, start = 204 } = {}) {
  const requests: { method: string; url: string; authorization: string | null; body: unknown }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    requests.push({
      method,
      url: String(input),
      authorization: new Headers(init?.headers).get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (method === "POST") return new Response(null, { status: start });
    return Response.json({ workflow_runs: lastStart === null ? [] : [{ created_at: lastStart }] }, { status: list });
  }) as unknown as typeof fetch;
  return { requests, fetchImpl };
}

describe("starting the Index robot when GitHub's timer has not", () => {
  it("leaves the robot alone when it started recently", async () => {
    const { requests, fetchImpl } = github(ago(START_AFTER_MS - 1));
    await expect(startIndexIfLate("token", NOW, fetchImpl)).resolves.toMatchObject({ started: false });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("starts it once, on main and in the robot's own repository, when it is late", async () => {
    const { requests, fetchImpl } = github(ago(START_AFTER_MS));
    await expect(startIndexIfLate("token", NOW, fetchImpl)).resolves.toEqual({ started: true, lastStart: ago(START_AFTER_MS) });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      method: "POST",
      url: "https://api.github.com/repos/noobshole/svalin-index/actions/workflows/build.yml/dispatches",
      authorization: "Bearer token",
      body: { ref: "main" },
    });
  });

  it("starts it when it has never run", async () => {
    const { fetchImpl } = github(null);
    await expect(startIndexIfLate("token", NOW, fetchImpl)).resolves.toEqual({ started: true, lastStart: null });
  });

  it("starts nothing when GitHub's list cannot be read, and never repeats the token in the error", async () => {
    const refused = github(ago(0), { list: 401 });
    await expect(startIndexIfLate("secret-token", NOW, refused.fetchImpl)).rejects.toThrow(/^GitHub answered 401 to GET \/runs$/);
    expect(refused.requests).toHaveLength(1);

    const odd = github("not a date");
    await expect(startIndexIfLate("secret-token", NOW, odd.fetchImpl)).rejects.toThrow("no readable date");
    expect(odd.requests).toHaveLength(1);
  });

  it("reports a start GitHub refused", async () => {
    const { fetchImpl } = github(ago(START_AFTER_MS * 2), { start: 403 });
    await expect(startIndexIfLate("secret-token", NOW, fetchImpl)).rejects.toThrow(/^GitHub answered 403 to POST \/dispatches$/);
  });
});
