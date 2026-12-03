import { describe, expect, it, vi } from "vitest";

import { startIfLate, TIMED_WORKFLOWS } from "../src/lib/index-timer.js";
import worker from "../src/worker.js";

const [ROBOT, MONITOR] = TIMED_WORKFLOWS;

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
    const { requests, fetchImpl } = github(ago(ROBOT.lateAfterMs - 1));
    await expect(startIfLate("token", ROBOT, NOW, fetchImpl)).resolves.toMatchObject({ started: false });
    expect(requests.map((request) => request.method)).toEqual(["GET"]);
  });

  it("starts it once, on main and in the robot's own repository, when it is late", async () => {
    const { requests, fetchImpl } = github(ago(ROBOT.lateAfterMs));
    await expect(startIfLate("token", ROBOT, NOW, fetchImpl)).resolves.toEqual({ started: true, lastStart: ago(ROBOT.lateAfterMs) });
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
    await expect(startIfLate("token", ROBOT, NOW, fetchImpl)).resolves.toEqual({ started: true, lastStart: null });
  });

  it("starts nothing when GitHub's list cannot be read, and never repeats the token in the error", async () => {
    const refused = github(ago(0), { list: 401 });
    await expect(startIfLate("secret-token", ROBOT, NOW, refused.fetchImpl)).rejects.toThrow(/^GitHub answered 401 to GET \/runs$/);
    expect(refused.requests).toHaveLength(1);

    const odd = github("not a date");
    await expect(startIfLate("secret-token", ROBOT, NOW, odd.fetchImpl)).rejects.toThrow("no readable date");
    expect(odd.requests).toHaveLength(1);
  });

  it("starts the Monitor when its last run is from the hour before, and only then", async () => {
    const hourly = github(ago(59 * 60 * 1000));
    await expect(startIfLate("token", MONITOR, NOW, hourly.fetchImpl)).resolves.toMatchObject({ started: true });
    expect(hourly.requests[1]?.url).toBe("https://api.github.com/repos/noobshole/svalin-index/actions/workflows/monitor.yml/dispatches");

    const justRan = github(ago(20 * 60 * 1000));
    await expect(startIfLate("token", MONITOR, NOW, justRan.fetchImpl)).resolves.toMatchObject({ started: false });
  });

  it("still starts the Monitor when the robot cannot be started", async () => {
    const started: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/build.yml/")) return new Response(null, { status: 500 });
      if (init?.method !== "POST") return Response.json({ workflow_runs: [] });
      started.push(url);
      return new Response(null, { status: 204 });
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await worker.scheduled(null, { INDEX_ROBOT_TOKEN: "secret-token" });
      expect(started).toEqual(["https://api.github.com/repos/noobshole/svalin-index/actions/workflows/monitor.yml/dispatches"]);
      expect(error.mock.calls.flat().join()).toContain("build.yml");
      expect([...log.mock.calls, ...error.mock.calls].flat().join()).not.toContain("secret-token");
    } finally {
      vi.unstubAllGlobals();
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("reports a start GitHub refused", async () => {
    const { fetchImpl } = github(ago(ROBOT.lateAfterMs * 2), { start: 403 });
    await expect(startIfLate("secret-token", ROBOT, NOW, fetchImpl)).rejects.toThrow(/^GitHub answered 403 to POST \/dispatches$/);
  });
});
