import { describe, expect, it } from "vitest";

import type { ChainPool } from "../src/ratings/chain-pools.js";
import { intearPriceList, poolPrices, pricesFromIntearAndPools } from "../src/ratings/intear-near-prices.js";
import type { NearPriceList } from "../src/sources/near-source.js";

const REGISTRY = new Set(["wrap.near", "usdt.tether-token.near", "aurora"]);
const e = (price: string, symbol: string, decimal: number) => ({ price, symbol, decimal });

/** Rhea's last list: the tokens the Index keeps, with their symbols, decimals and last prices. */
const previous: NearPriceList = {
  "wrap.near": e("2.98", "wNEAR", 24),
  "usdt.tether-token.near": e("0.9992", "USDt", 6),
  aurora: e("1653.8", "ETH", 18),
  "rhea.near": e("0.0249", "RHEA", 18),
  "deep.near": e("3.49", "DEEP", 18),
  "gone.near": e("0.0001", "GONE", 18),
};

/** Intear's list: no ETH `aurora`, no DEEP and no GONE, and one token the Index never had. */
const intear: NearPriceList = {
  "wrap.near": e("3.00", "wNEAR", 24),
  "usdt.tether-token.near": e("1", "USDt", 6),
  "rhea.near": e("0.025", "RHEA", 18),
  "deep.near": e("0", "DEEP", 18),
  "new.near": e("1", "NEW", 18),
};

const raw = (amount: number, decimals: number) => BigInt(Math.round(amount * 1e6)) * 10n ** BigInt(decimals - 6);
let id = 0;
const simple = (a: string, amountA: bigint, b: string, amountB: bigint, kind = "SIMPLE_POOL"): ChainPool => ({
  id: id++,
  pool_kind: kind,
  token_account_ids: [a, b],
  amounts: [String(amountA), String(amountB)],
});

// wNEAR at $3.00 against USDt: 1M wNEAR and $3M. ETH `aurora`: a stale pool, 8 ETH against 8,400
// wNEAR ($25.2K), $3,150 each, as on NEAR on 30 November 2026. DEEP: 10,000 DEEP against 11,000
// wNEAR ($33K), $3.30 each.
const pools: ChainPool[] = [
  simple("wrap.near", raw(1_000_000, 24), "usdt.tether-token.near", raw(3_000_000, 6)),
  simple("aurora", raw(8, 18), "wrap.near", raw(8_400, 24)),
  simple("deep.near", raw(10_000, 18), "wrap.near", raw(11_000, 24)),
];

describe("Intear's API", () => {
  const NOW = Date.UTC(2026, 11, 4);
  const answer = {
    height: 227392791,
    timestamp_millis: NOW - 1_000,
    columns: ["account_id", "price_usd", "symbol", "decimals"],
    rows: [["wrap.near", "3.4152406301911199954", "wNEAR", 24], ["deep.near", "0", "DEEP", 18]],
  };

  it("is read into Rhea's format by its column names, with the prices as they were sent", () => {
    expect(intearPriceList(answer, NOW)).toEqual({
      "wrap.near": e("3.4152406301911199954", "wNEAR", 24),
      "deep.near": e("0", "DEEP", 18),
    });
  });

  it("is refused when its block is over an hour old", () => {
    expect(() => intearPriceList({ ...answer, timestamp_millis: NOW - 61 * 60_000 }, NOW)).toThrow(/61 minutes old/);
  });

  it("is refused when it is something else or a column is missing", () => {
    expect(() => intearPriceList({ error: { code: "unavailable" } }, NOW)).toThrow(/did not answer with tokens/);
    expect(() => intearPriceList(null, NOW)).toThrow(/did not answer with tokens/);
    expect(() => intearPriceList({ ...answer, columns: ["account_id", "symbol", "decimals"] }, NOW)).toThrow(/left out price_usd/);
  });
});

describe("prices without Rhea: Intear and NEAR's own pools", () => {
  it("keeps the Index's tokens and prices each from Intear, then its pool, then its last price", () => {
    const { prices, from } = pricesFromIntearAndPools(previous, intear, pools, REGISTRY);
    expect(Object.keys(prices)).toEqual(Object.keys(previous));
    expect(prices["wrap.near"].price).toBe("3.00");
    expect(prices["rhea.near"]).toEqual(e("0.025", "RHEA", 18));
    expect(Number(prices["deep.near"].price)).toBeCloseTo(3.3, 6);
    expect(prices["gone.near"].price).toBe("0.0001");
    expect(prices["new.near"]).toBeUndefined();
    expect(from).toEqual({ intear: 3, pools: 1, carried: 2, registryCarried: ["aurora"] });
  });

  it("keeps a registry token's last price when Intear lacks it, never a lone pool's", () => {
    const { prices } = pricesFromIntearAndPools(previous, intear, pools, REGISTRY);
    expect(prices.aurora.price).toBe("1653.8");
  });

  it("refuses the run when Intear's price for a registry token is far from its deep pools", () => {
    const off = { ...intear, "wrap.near": e("3.40", "wNEAR", 24) };
    expect(() => pricesFromIntearAndPools(previous, off, pools, REGISTRY)).toThrow(/wrap\.near.*from its pools on NEAR/);
  });

  it("refuses the run without an Intear price for wNEAR", () => {
    const { "wrap.near": _, ...noNear } = intear;
    expect(() => pricesFromIntearAndPools(previous, noNear, pools, REGISTRY)).toThrow(/no wNEAR price/);
  });

  it("leaves a registry token unpriced when neither Intear nor its last price prices it", () => {
    const unpriced = { ...previous, aurora: e("0", "ETH", 18) };
    const { prices, from } = pricesFromIntearAndPools(unpriced, intear, pools, REGISTRY);
    expect(prices.aurora.price).toBe("0");
    expect(from.registryCarried).toEqual([]);
  });

  it("reads a price only from two-token constant-product pools with enough money on the other side", () => {
    const anchors = new Map([["wrap.near", 3]]);
    const decimals = (contract: string) => previous[contract]?.decimal;
    const mixed = [
      simple("deep.near", raw(10_000, 18), "wrap.near", raw(11_000, 24), "STABLE_SWAP"),
      simple("gone.near", raw(10_000, 18), "wrap.near", raw(100, 24)),
    ];
    expect(poolPrices(mixed, anchors, decimals, 1_000).size).toBe(0);
    expect(poolPrices(mixed, anchors, decimals, 100).get("gone.near")?.price).toBeCloseTo(0.03, 9);
  });
});
