import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Pace, Places } from "../src/lib/fetch.js";

describe("a crowd of sell checks", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());

  const lasting = (ms: number) => () => new Promise<number>((resume) => setTimeout(() => resume(Date.now()), ms));

  it("runs a few at once, lets the next ones wait for a place, and asks the rest to come back", async () => {
    const places = new Places(2, 1_000);
    const outcomes = [600, 600, 600, 600, 600].map((ms) => places.run(lasting(ms)).then(() => "done", (error) => error.code as string));
    await vi.runAllTimersAsync();
    expect(await Promise.all(outcomes)).toEqual(["done", "done", "done", "done", "busy"]);
  });

  it("frees the place of a check that failed, and of one that was dropped without a word", async () => {
    const places = new Places(1, 1_000, 5_000);
    await expect(places.run(() => Promise.reject(new Error("no answer")))).rejects.toThrow("no answer");
    expect(await places.run(async () => "next")).toBe("next");

    void places.run(() => new Promise(() => {}));
    const early = places.run(async () => "early").catch((error) => error.status as number);
    await vi.advanceTimersByTimeAsync(1_200);
    expect(await early).toBe(503);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await places.run(async () => "later")).toBe("later");
  });

  it("starts no more calls in a second than the provider allows", async () => {
    const pace = new Pace(4);
    const starts = Array.from({ length: 9 }, () => pace.turn().then(() => Date.now() - 1_000_000));
    await vi.runAllTimersAsync();
    expect(await Promise.all(starts)).toEqual([0, 250, 500, 750, 1_000, 1_250, 1_500, 1_750, 2_000]);
  });

  it("starts nothing while it rests, not even a call that already had its turn, and keeps the pace afterwards", async () => {
    const pace = new Pace(4);
    const starts = Array.from({ length: 4 }, () => pace.turn().then(() => Date.now() - 1_000_000));
    await vi.advanceTimersByTimeAsync(300);
    pace.rest(1_000);
    await vi.runAllTimersAsync();
    expect((await Promise.all(starts)).slice(0, 2)).toEqual([0, 250]);
    const rested = (await Promise.all(starts)).slice(2);
    expect(rested[0]).toBeGreaterThanOrEqual(1_300);
    expect(rested[1]! - rested[0]!).toBeGreaterThanOrEqual(250);
  });
});
