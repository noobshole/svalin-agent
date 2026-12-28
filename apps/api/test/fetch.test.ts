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

  it("lets light calls fill the gaps between heavy ones, and never lets either kind pass its limit", async () => {
    let seed = 7;
    const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
    const pace = new Pace(9, 4);
    const starts: { at: number; heavy: boolean }[] = [];
    const calls: Promise<void>[] = [];
    for (let index = 0; index < 300; index += 1) {
      const heavy = random() < 0.4;
      calls.push(pace.turn(heavy).then(() => void starts.push({ at: Date.now(), heavy })));
      // They come in bursts, with quiet moments in between.
      if (random() < 0.1) await vi.advanceTimersByTimeAsync(random() * 3_000);
    }
    await vi.runAllTimersAsync();
    await Promise.all(calls);
    const within = (from: { at: number }, some: typeof starts) => some.filter(({ at }) => at >= from.at && at < from.at + 1_000).length;
    const heavies = starts.filter(({ heavy }) => heavy);
    expect(starts).toHaveLength(300);
    expect(Math.max(...starts.map((start) => within(start, starts)))).toBeLessThanOrEqual(10);
    expect(Math.max(...heavies.map((start) => within(start, heavies)))).toBeLessThanOrEqual(5);

    // With nothing heavy in the way, light calls get the whole of the limit; a heavy one still waits its turn.
    const alone = new Pace(10, 5);
    const from = Date.now();
    const mixed = [false, true, true, false, false, true].map((heavy) => alone.turn(heavy).then(() => Date.now() - from));
    await vi.runAllTimersAsync();
    expect(await Promise.all(mixed)).toEqual([0, 100, 300, 200, 400, 500]);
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
