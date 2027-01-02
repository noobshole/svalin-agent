import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mapParts, type KnownPool } from "../src/ratings/solana-index.js";
import { PoolMap, partName, type MapPart, type MappedPool } from "../src/sell/pool-map.js";
import { NOW, OTHER_TOKEN, OWN, SOL, TOKEN, USDC, fake, world, type Pool } from "./solana-world.js";

const DAY_S = 86_400;
const now = NOW / 1000;
const EXCHANGES = ["meteora", "meteora-damm-v2", "raydium", "orca", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", "dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n", "ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY", "REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2", "HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq"];
const PRICES = { SOL: 60, USDC: 1, USDT: 1 };

/** A pool on the map, and the tokens it held then: by default fewer than the 5,000,000 it holds now, so somebody has used it since. */
type Entry = { pool: Pool; since?: number; movedSince?: number; tokens?: number };
const UNUSED = 5_000_000;
/** The map a robot would have made of these pools `ageS` seconds ago. Balances have moved since unless told. */
function mapOf(token: string, entries: Entry[], { ageS = 3_600, readAgeS = ageS }: { ageS?: number; readAgeS?: number } = {}) {
  const pools: MappedPool[] = entries.map(({ pool, since = now - 10 * DAY_S, movedSince = 0, tokens = 4_950_000 }) => [pool.address, since, movedSince, tokens * 1e6]);
  return (part: string): MapPart => ({ at: now - ageS, read: Object.fromEntries(EXCHANGES.map((name) => [name, now - readAgeS])), tokens: part === partName(token) ? { [token]: pools } : {} });
}
const searches = (calls: string[]) => calls.filter((call) => call === "getProgramAccounts").length;
const solana = (calls: string[]) => calls.filter((call) => call.startsWith("get")).length;

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe("the sell check with a map of pools", () => {
  const strangers: Pool = { address: fake(1), exchange: "pumpswap", money: 1_000 };

  it("gives the answer a search gives, with five questions to Solana and no search", async () => {
    const pools: Pool[] = [strangers, { address: fake(2), exchange: "raydium", money: 500 }, { address: fake(3), exchange: "orca", money: 300, volume: 0 }];
    const searched = world({ [TOKEN]: pools });
    const mapped = world({ [TOKEN]: pools }, { map: mapOf(TOKEN, pools.map((pool) => ({ pool }))) });
    const [slow, quick] = [await searched.check(), await mapped.check()];
    // The search never sees the stranger's pool: Raydium alone carries the sale, so it stops there.
    expect(slow).toMatchObject({ verdict: "allow", realMoneyUsd: 30_000 });
    expect(quick).toMatchObject({ verdict: "allow", realMoneyUsd: 90_000 });
    expect(quick.pools.find((pool) => pool.address === fake(3))).toMatchObject({ counted: false, leftOut: "no-trades-in-24h" });
    expect(searches(mapped.calls)).toBe(0);
    expect(solana(mapped.calls)).toBeLessThanOrEqual(5);
  });

  it("counts Orca's first pools, which Orca's own list leaves out", async () => {
    // ORCA itself, 28 December 2026: $237,000 without them, $776,000 with them.
    const pools: Pool[] = [{ address: fake(1), exchange: "orca", money: 400 }, { address: fake(2), exchange: "orca-old", money: 900 }];
    expect(await world({ [TOKEN]: pools }).check()).toMatchObject({ verdict: "allow", realMoneyUsd: 24_000 });
    const sale = await world({ [TOKEN]: pools }, { map: mapOf(TOKEN, pools.map((pool) => ({ pool }))) }).check();
    expect(sale).toMatchObject({ verdict: "allow", realMoneyUsd: 78_000 });
    expect(sale.pools.map((pool) => pool.dex)).toEqual(["orca", "orca"]);
  });

  it("searches only the launch curves for a thin token, and still blocks it", async () => {
    const thin: Pool = { address: fake(1), exchange: "raydium", money: 10 };
    const { check, calls } = world({ [TOKEN]: [thin] }, { map: mapOf(TOKEN, [{ pool: thin }]) });
    expect(await check()).toMatchObject({ verdict: "block", realMoneyUsd: 600 });
    expect(searches(calls)).toBe(2);
    expect(calls).not.toContain("getTokenLargestAccounts");
    const without = world({ [TOKEN]: [thin] });
    expect(await without.check()).toMatchObject({ verdict: "block", realMoneyUsd: 600 });
    expect(searches(without.calls)).toBeGreaterThan(7);
  });

  it("searches everything for a token that is not on the map", async () => {
    const pools: Pool[] = [{ address: fake(1), exchange: "zerofi", money: 1_000 }];
    const { check, calls } = world({ [TOKEN]: pools }, { map: mapOf(OTHER_TOKEN, []) });
    expect(await check()).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });
    expect(searches(calls)).toBeGreaterThan(7);
  });

  it("searches again once the map is a day old, but still uses the places it knows", async () => {
    const pools: Pool[] = [{ ...strangers, money: 100 }, { address: fake(2), exchange: "zerofi", money: 1_000 }];
    const old = mapOf(TOKEN, [{ pool: pools[0]! }], { ageS: 25 * 3_600 });
    const { check, calls } = world({ [TOKEN]: pools }, { map: old });
    expect(await check()).toMatchObject({ verdict: "allow", realMoneyUsd: 66_000 });
    expect(searches(calls)).toBeGreaterThan(7);
    // An exchange that could not be read for a day is searched, however fresh the rest is.
    const stale = world({ [TOKEN]: pools }, { map: mapOf(TOKEN, [{ pool: pools[0]! }], { ageS: 60, readAgeS: 25 * 3_600 }) });
    expect(await stale.check()).toMatchObject({ verdict: "allow", realMoneyUsd: 66_000 });
    // Nor does one that is said to have been read next week.
    const ahead = world({ [TOKEN]: pools }, { map: mapOf(TOKEN, [{ pool: pools[0]! }], { readAgeS: -7 * DAY_S }) });
    expect(await ahead.check()).toMatchObject({ verdict: "allow", realMoneyUsd: 66_000 });
  });

  it("believes no money the map claims, only what Solana holds now", async () => {
    const emptied: Pool = { address: fake(1), exchange: "raydium", money: 0.001 };
    const map = mapOf(TOKEN, [{ pool: emptied }]);
    expect(await world({ [TOKEN]: [emptied] }, { map }).check()).toMatchObject({ verdict: "block", realMoneyUsd: 0.06 });
    // Another token's rich pool, a wallet, an address nobody uses and broken entries add nothing.
    const other: Pool = { address: fake(5), exchange: "raydium", money: 9_000 };
    const lies = (part: string) => ({
      ...mapOf(TOKEN, [])(part),
      tokens: { [TOKEN]: [[other.address, 1, now, 9e15], [fake(80_000), 1, now, 9e15], [fake(77), 1, now, 9e15], ["not an address", 1, 1, 1], [fake(78), -1, 0, 0], [fake(79), "x", 0, 0], null, 7, []] },
    });
    const { check } = world({ [TOKEN]: [emptied], [OTHER_TOKEN]: [other] }, { map: lies });
    const sale = await check();
    expect(sale).toMatchObject({ verdict: "block", realMoneyUsd: 0.06 });
    expect(sale.pools.map((pool) => pool.address)).toEqual([emptied.address]);
  });

  it("asks Solana for the age and the trades the map does not know", async () => {
    const young: Pool = { ...strangers, ageHours: 5 };
    // First seen an hour ago, so it may be new. Solana says it is.
    const fresh = world({ [TOKEN]: [young] }, { map: mapOf(TOKEN, [{ pool: young, since: now - 3_600 }]) });
    expect(await fresh.check()).toMatchObject({ verdict: "block", realMoneyUsd: 0, pools: [{ leftOut: "newer-than-a-day" }] });
    // Nothing moved since the map was made, or for two days before it: Solana is asked, and says nobody traded.
    const idle: Pool = { ...strangers, lastTradeHours: 40 };
    const quiet = world({ [TOKEN]: [idle] }, { map: mapOf(TOKEN, [{ pool: idle, tokens: UNUSED, movedSince: now - 2 * DAY_S }]) });
    expect(await quiet.check()).toMatchObject({ verdict: "block", realMoneyUsd: 0, pools: [{ leftOut: "no-trades-in-24h" }] });
    // Collecting its fees since then has taken some of its money, and none of its tokens.
    const swept = world({ [TOKEN]: [{ ...idle, feesHours: 1 }] }, { map: mapOf(TOKEN, [{ pool: idle, tokens: UNUSED }]) });
    expect(await swept.check()).toMatchObject({ verdict: "block", realMoneyUsd: 0, pools: [{ leftOut: "no-trades-in-24h" }] });
    // It moved between two builds of the map within the day: no question is needed.
    const used = world({ [TOKEN]: [strangers] }, { map: mapOf(TOKEN, [{ pool: strangers, tokens: UNUSED, movedSince: now - 7_200 }]) });
    expect(await used.check()).toMatchObject({ verdict: "allow", realMoneyUsd: 60_000 });
    expect(used.calls).not.toContain("getSignaturesForAddress");
  });

  it("does without an exchange's list when the map names its pools, and only then", async () => {
    const pool: Pool = { address: fake(1), exchange: "raydium", money: 200 };
    const down = ["api-v3.raydium.io"];
    expect(await world({ [TOKEN]: [pool] }, { down, map: mapOf(TOKEN, [{ pool }]) }).check()).toMatchObject({ verdict: "caution", realMoneyUsd: 12_000 });
    const refused = { status: 503, message: expect.stringContaining("Raydium did not answer") };
    await expect(world({ [TOKEN]: [pool] }, { down }).check()).rejects.toMatchObject(refused);
    await expect(world({ [TOKEN]: [pool] }, { down, map: mapOf(TOKEN, []) }).check()).rejects.toMatchObject(refused);
    await expect(world({ [TOKEN]: [pool] }, { down, map: mapOf(TOKEN, [{ pool }], { ageS: 25 * 3_600 }) }).check()).rejects.toMatchObject(refused);
  });

  it("counts a pool once when a list and the map both name it, at the lower of what it claims and holds", async () => {
    const pool: Pool = { address: fake(1), exchange: "orca", money: 1_000 };
    const sale = await world({ [TOKEN]: [pool] }, { map: mapOf(TOKEN, [{ pool }]) }).check();
    expect(sale).toMatchObject({ realMoneyUsd: 60_000, data: { poolsListed: 1 } });
    expect(sale.pools).toMatchObject([{ dex: "orca", volume24hUsd: 5_000, shownUsd: 120_000 }]);
  });

  it.each([
    ["down", { down: ["map.example"] }, () => ({})],
    ["not JSON objects", {}, () => "soon"],
    ["without tokens", {}, () => ({ at: now, read: {} })],
    ["dated in the future", {}, () => ({ ...mapOf(TOKEN, [])(partName(TOKEN)), at: now + 5 * DAY_S })],
  ])("answers as without a map when it is %s, for one call more", async (_, options, map) => {
    const pools: Pool[] = [{ address: fake(1), exchange: "meteora", money: 10 }, { address: fake(2), exchange: "zerofi", money: 800 }, { address: fake(3), exchange: "raydium", money: 5_000, other: OTHER_TOKEN }];
    const tokens = { [TOKEN]: pools, [OTHER_TOKEN]: [{ address: fake(9), exchange: "raydium", money: 50 } as const] };
    const [plain, broken] = [world(tokens), world(tokens, { ...options, map })];
    const [expected, got] = [await plain.check(), await broken.check()];
    expect(got).toEqual(expected);
    expect(broken.calls.length).toBe(plain.calls.length + 1);
  });

  it("agrees with the truth on 400 random tokens, whatever the map missed", async () => {
    let seed = 20_261_228;
    const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    let differs = 0;
    for (let round = 0; round < 400; round += 1) {
      const pools: Pool[] = Array.from({ length: 1 + Math.floor(random() * 9) }, (_, index) => ({
        address: random() < 0.2 && index === 0 ? OWN : fake(1_000 + round * 20 + index),
        exchange: index === 0 ? "pumpswap" : pick(["meteora", "raydium", "orca", "pumpswap", "zerofi"] as const),
        money: Number((10 ** (random() * 5 - 1)).toFixed(6)),
        ageHours: pick([2, 23, 30, 500]),
        lastTradeHours: pick([0.2, 1, 20, 30]),
      }));
      for (const pool of pools) {
        pool.lastTradeHours = Math.min(pool.lastTradeHours!, pool.ageHours!);
        if (pool.lastTradeHours > 24) pool.volume = 0;
      }
      // The robot came by 1 to 23 hours ago and saw the pools there were, some for the first time.
      const ageS = Math.floor((1 + random() * 22) * 3_600);
      const there = pools.filter((pool) => pool.ageHours! * 3_600 > ageS);
      const map = mapOf(TOKEN, there.map((pool) => ({ pool, since: random() < 0.5 ? now - ageS : now - pool.ageHours! * 3_600, tokens: pool.lastTradeHours! * 3_600 < ageS ? UNUSED / 2 : UNUSED })), { ageS });
      const sale = await world({ [TOKEN]: pools }, there.length > 0 ? { map } : {}).check();
      const truth = pools.filter((pool) => pool.ageHours! >= 24 && pool.lastTradeHours! <= 24).reduce((sum, pool) => sum + pool.money * 60, 0);
      // Never a dollar that is not there, and never a block of a token that has the money.
      expect(sale.realMoneyUsd).toBeLessThanOrEqual(truth + 0.05);
      if (truth >= 19_000) expect(sale.verdict).not.toBe("block");
      if (there.length > 0 && Math.abs(sale.realMoneyUsd - truth) > 0.05 * truth + 1) differs += 1;
    }
    expect(differs).toBe(0);
  });
});

describe("the map file", () => {
  const known = (n: number, moneyRaw: number, token = TOKEN): KnownPool => ({ address: fake(n), program: "x", token, money: SOL, tokenVault: fake(n + 1), moneyVault: fake(n + 2), since: 5, movedSince: 7, sameSince: 8, moneyRaw, tokenRaw: moneyRaw / 2 });

  it("comes in 256 parts, each token in the one its address starts with, the most money first", () => {
    const pools = [known(1, 2e9), known(4, 90e9), known(7, 1e9), known(10, 40e9, OTHER_TOKEN), ...Array.from({ length: 40 }, (_, index) => known(100 + index * 3, 3e9))];
    const parts = mapParts(pools, PRICES, 1_000, { raydium: 900 });
    expect(parts.size).toBe(256);
    const own = parts.get(partName(TOKEN))!;
    expect(own).toMatchObject({ at: 1_000, read: { raydium: 900 } });
    expect(own.tokens[TOKEN]![0]).toEqual([fake(4), 5, 7, 45e9]);
    expect(own.tokens[TOKEN]).toHaveLength(28);
    // $60 is not worth a place.
    expect(mapParts([known(7, 1e9)], PRICES, 1, {}).get(partName(TOKEN))!.tokens).toEqual({});
    expect([...parts.values()].filter((part) => Object.keys(part.tokens).length > 0).length).toBeLessThanOrEqual(2);
  });

  it("is asked for once in ten minutes, serves its last copy while it cannot be read, and rests after a failure", async () => {
    let [clock, up, asked] = [NOW, true, 0];
    const map = new PoolMap("https://map.example/pools", (async () => ((asked += 1), up ? Response.json(mapOf(TOKEN, [{ pool: { address: fake(1), exchange: "orca", money: 1 } }])(partName(TOKEN))) : new Response("busy", { status: 503 }))) as typeof fetch, 1_000, () => clock);
    expect((await map.of(TOKEN))?.pools).toHaveLength(1);
    await map.of(TOKEN);
    expect(asked).toBe(1);
    [clock, up] = [clock + 11 * 60_000, false];
    expect((await map.of(TOKEN))?.pools).toHaveLength(1);
    expect(await map.of(OTHER_TOKEN)).toBeNull();
    expect(asked).toBe(2);
    [clock, up] = [clock + 61_000, true];
    expect((await map.of(TOKEN))?.pools).toHaveLength(1);
    expect(asked).toBe(3);
  });
});
