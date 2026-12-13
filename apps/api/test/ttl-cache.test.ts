import { describe, expect, it } from "vitest";

import { TtlCache } from "../src/lib/ttl-cache.js";

describe("TtlCache", () => {
  it("never makes one caller wait on another's unfinished work (13 Dec 2026)", async () => {
    // On Cloudflare Workers the first visitor's work is cancelled when they leave, so it never settles.
    const cache = new TtlCache<string>(60_000);
    void cache.getOrCompute("coin", () => new Promise<string>(() => undefined));
    expect(await cache.getOrCompute("coin", async () => "answer")).toBe("answer");
    // The finished answer is shared from then on.
    expect(await cache.getOrCompute("coin", async () => "other")).toBe("answer");
  });

  it("keeps nothing when the work fails", async () => {
    const cache = new TtlCache<string>(60_000);
    await expect(cache.getOrCompute("coin", async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await cache.getOrCompute("coin", async () => "answer")).toBe("answer");
  });
});
