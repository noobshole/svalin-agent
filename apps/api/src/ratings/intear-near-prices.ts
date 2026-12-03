/**
 * The Index's price list without Rhea's web API, for when Rhea refuses the Index robot (it has
 * answered 403 to GitHub's machines since 30 November 2026). Deterministic: no I/O.
 *
 * A grade depends only on the registry tokens' USD prices (wNEAR, stablecoins, liquid staking and so
 * on) and the money in the pools, which the robot reads from NEAR itself. So:
 * - Registry tokens take Intear's price (api.intea.rs, its own indexer of NEAR's pools), checked
 *   against the price NEAR's deep pools imply. A gap over `MAX_REGISTRY_GAP` refuses the run, since a
 *   wrong anchor would move every grade. A registry token Intear does not price keeps the last price
 *   it had: a pool alone is not trusted for one. ETH `aurora`, which Intear does not price, has two
 *   pools on NEAR that last traded near $3,170 (30 November 2026, when ETH stood near $1,660).
 * - Every other token keeps its place in the list it had: Intear's price if Intear has one, else the
 *   price of its deepest pool against a registry token, else the last price it had.
 * The token list itself does not change, so no token leaves the Index while Rhea is away.
 */
import type { ChainPool } from "./chain-pools.js";
import type { NearPriceList } from "../sources/near-source.js";

/** The largest gap allowed between Intear's price for a registry token and its deep pools' price. */
export const MAX_REGISTRY_GAP = 0.05;
/** The oldest block an answer of Intear's API may be as of: an indexer that stopped still answers. */
const MAX_INTEAR_AGE_MS = 60 * 60 * 1000;
/** Registry money a pool needs on its other side for its price to check a registry token's. */
const CHECK_POOL_USD = 50_000;
/** ... to price a token Intear does not price, other than a registry token. */
const TOKEN_POOL_USD = 1_000;

export type PricedFrom = {
  /** Prices taken from Intear. */
  intear: number;
  /** Prices taken from a pool on NEAR. */
  pools: number;
  /** Tokens neither priced, which keep the last price they had. */
  carried: number;
  /** Registry tokens Intear does not price, which keep the last price they had. */
  registryCarried: string[];
};

/**
 * Intear's answer to `tokens.get` (https://docs.intear.tech/api/reference/tokens/) in Rhea's format.
 * Throws when it is not that answer or when its block is older than `MAX_INTEAR_AGE_MS`.
 */
export function intearPriceList(body: unknown, now: number): NearPriceList {
  const { timestamp_millis: at, columns, rows } = (body ?? {}) as { timestamp_millis?: unknown; columns?: unknown; rows?: unknown };
  if (typeof at !== "number" || !Array.isArray(columns) || !Array.isArray(rows)) throw new Error("Intear's API did not answer with tokens");
  if (now - at > MAX_INTEAR_AGE_MS) throw new Error(`Intear's prices are ${Math.round((now - at) / 60_000)} minutes old`);
  const [id, symbol, decimals, price] = ["account_id", "symbol", "decimals", "price_usd"].map((name) => {
    const column = columns.indexOf(name);
    if (column < 0) throw new Error(`Intear's API left out ${name}`);
    return column;
  });
  return Object.fromEntries(rows.map((row) => [row[id], { price: row[price], decimal: row[decimals], symbol: row[symbol] }]));
}

/**
 * Each token's price from its deepest two-token constant-product pool against a token in `anchors`,
 * with the USD value on that pool's other side. Stable and rated pools are left out: their reserves
 * are not a price.
 */
export function poolPrices(
  pools: readonly ChainPool[],
  anchors: ReadonlyMap<string, number>,
  decimals: (contract: string) => number | undefined,
  minOtherUsd: number,
): Map<string, { price: number; otherUsd: number }> {
  const best = new Map<string, { price: number; otherUsd: number }>();
  for (const pool of pools) {
    if (pool.pool_kind !== "SIMPLE_POOL" || pool.token_account_ids.length !== 2 || pool.amounts.length !== 2) continue;
    for (const side of [0, 1]) {
      const token = pool.token_account_ids[side];
      const other = pool.token_account_ids[1 - side];
      const anchor = anchors.get(other);
      const [tokenPlaces, otherPlaces] = [decimals(token), decimals(other)];
      if (token === other || anchor === undefined || tokenPlaces === undefined || otherPlaces === undefined) continue;
      const otherUsd = (Number(pool.amounts[1 - side]) / 10 ** otherPlaces) * anchor;
      const amount = Number(pool.amounts[side]) / 10 ** tokenPlaces;
      if (!(otherUsd >= minOtherUsd) || !(amount > 0) || !Number.isFinite(otherUsd / amount)) continue;
      const seen = best.get(token);
      if (!seen || seen.otherUsd < otherUsd) best.set(token, { price: otherUsd / amount, otherUsd });
    }
  }
  return best;
}

const positive = (text: string | undefined) => {
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * The price list for this run, in Rhea's format: `previous`'s tokens, symbols and decimals, priced
 * from `intear` and `pools`. Throws when Intear has no wNEAR price or when a registry token's two
 * prices disagree.
 */
export function pricesFromIntearAndPools(
  previous: NearPriceList,
  intear: NearPriceList,
  pools: readonly ChainPool[],
  registry: ReadonlySet<string>,
): { prices: NearPriceList; from: PricedFrom } {
  const decimals = (contract: string) => {
    const places = previous[contract]?.decimal ?? intear[contract]?.decimal;
    return Number.isInteger(places) ? places : undefined;
  };
  if (positive(intear["wrap.near"]?.price) === null) throw new Error("Intear's price list has no wNEAR price");

  // The registry anchors: Intear's prices, each checked against its deep pools priced by the others.
  const anchors = new Map<string, number>();
  for (const contract of registry) {
    const price = positive(intear[contract]?.price);
    if (price !== null && decimals(contract) !== undefined) anchors.set(contract, price);
  }
  for (const [contract, price] of anchors) {
    const others = new Map([...anchors].filter(([other]) => other !== contract));
    const fromPools = poolPrices(pools, others, decimals, CHECK_POOL_USD).get(contract);
    if (fromPools && Math.abs(fromPools.price / price - 1) > MAX_REGISTRY_GAP) {
      const gap = ((fromPools.price / price - 1) * 100).toFixed(1);
      throw new Error(`Intear prices ${contract} at ${price}, ${gap}% from its pools on NEAR (${fromPools.price.toPrecision(6)})`);
    }
  }
  const registryCarried: string[] = [];
  for (const contract of [...registry].sort()) {
    const last = positive(previous[contract]?.price);
    if (anchors.has(contract) || last === null || decimals(contract) === undefined) continue;
    anchors.set(contract, last);
    registryCarried.push(contract);
  }

  const tokenPools = poolPrices(pools, anchors, decimals, TOKEN_POOL_USD);
  const prices: NearPriceList = {};
  const from: PricedFrom = { intear: 0, pools: 0, carried: 0, registryCarried };
  for (const [contract, entry] of Object.entries(previous)) {
    let price: string | null;
    if (registry.has(contract)) {
      const carried = registryCarried.includes(contract);
      price = !anchors.has(contract) ? null : carried ? entry.price : intear[contract].price;
      if (price !== null) from[carried ? "carried" : "intear"] += 1;
    } else if (positive(intear[contract]?.price) !== null) {
      price = intear[contract].price;
      from.intear += 1;
    } else if (tokenPools.has(contract)) {
      price = String(tokenPools.get(contract)!.price);
      from.pools += 1;
    } else {
      price = positive(entry.price) === null ? null : entry.price;
      if (price !== null) from.carried += 1;
    }
    // A registry token with no price at all is left unpriced, so it counts nothing (as with Rhea).
    prices[contract] = { ...entry, price: price ?? "0" };
  }
  return { prices, from };
}
