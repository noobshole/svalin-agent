/**
 * A Solana token's pools without an aggregator: the free pool lists of Meteora, Raydium and Orca, and
 * Solana itself for the exchanges that publish none. PumpSwap is always read, because most new tokens
 * trade there; the smaller exchanges and the launch curves only when the rest cannot carry a usual sale.
 *
 * PumpSwap cannot be searched: it has over 10 million accounts, and our provider refuses. The pools
 * pump.fun opens there have addresses that follow from the token's, and on 28 December 2026 those were 2,476
 * of the 2,490 holding $500 or more in a sample. The others are looked for among the token's largest holders.
 *
 * What a list says about a pool's age is not taken on trust. Raydium lets a creator choose the opening
 * time, and its daily volume can be lower than a pool a few hours old has already traded. So where the
 * exchange gives no start date of its own, Solana is asked whether the pool was in use a day ago.
 *
 * Whether anyone traded in a pool found on Solana is asked of the account that keeps the token for it. The pool's
 * own record also names whoever collects its fees, which pump.fun's programs do daily and which is no trade.
 *
 * A free Cloudflare Worker may make 50 outside calls per request. The limits below keep the most
 * demanding token under that (tested).
 */
import { SOLANA_POOL_PROGRAMS, WSOL_MINT } from "@svalin-agent/chain-config";
import { SOLANA_SELL_MONEY, type SellMoney } from "@svalin-agent/shared";

import { ApiError } from "../lib/errors.js";
import { callFetch } from "../lib/fetch.js";
import type { HeliusPortfolioSource } from "../sources/helius-source.js";
import type { PoolReader, TokenPools } from "./coingecko.js";
import type { PoolSnapshot } from "./engine.js";
import { MAP_SPEAKS_FOR_S, type Mapped, type PoolMap } from "./pool-map.js";
import { addressBytes, programAddress } from "./program-address.js";
import { ADDRESS_BYTES, nativeHoldings, vaultAddresses, type PoolAccount } from "./vaults.js";

type FetchLike = typeof fetch;
/** The reads this needs from Solana. */
export type PoolChain = Pick<HeliusPortfolioSource, "poolsNaming" | "accountHeads" | "largestOwners" | "tokenAmounts" | "rawAccounts" | "records" | "usedBefore" | "transactionADayAgo">;

/** Pools asked of each list, the most traded first, and kept per answer over all of them. Reading long lists is most of the work. */
const LIST_SIZE = { token: 12, through: 6 } as const;
export const POOLS_KEPT = 30;
/** Of those, places for pools paired with another token. A fake one can list billions, so it never takes a money pool's place. */
const THROUGH_KEPT = 10;
/** Pools read per search on Solana, of all it finds. */
const FOUND_KEPT = 30;
/** Calls spent on proving pools' age and trades: for the token itself, for one it is sold through, and for a second look. */
const PROOF_CALLS = { token: 6, through: 2, more: 3 } as const;
/** Of those, kept for the largest pool paired with another token. The rest go to pools paired with money: a fake pool can list billions. */
const PROOF_CALLS_THROUGH = 2;
const DAY_MS = 24 * 60 * 60_000;
const PRICE_TTL_MS = 60_000;
/** How long a transaction from a day ago serves, and how long a pool's last reading is remembered. */
const DAY_AGO_TTL_MS = 10 * 60_000;
const REMEMBER_MS = 60 * 60_000;
const REMEMBERED_POOLS = 5_000;

const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const PUMP_FUN = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const RAYDIUM_CLMM = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
/** What pump.fun pairs a token with when it opens the token's PumpSwap pool, always as pool number 0. */
const PUMP_FUN_MONEY = Object.entries(SOLANA_SELL_MONEY).flatMap(([mint, money]) => (money === "USDT" ? [] : [mint]));
const FIRST_POOL = new Uint8Array(2);

/** An exchange, and in how many of a pool's two places to look for the token: a call each. */
type Search = [program: string, places: number];
/**
 * Searched on Solana when the lists and PumpSwap cannot carry a usual sale: Meteora DLMM Pro, the curves of
 * Meteora and Raydium, ZeroFi, Byreal and PancakeSwap. All of them, even for a token with another one to
 * follow: a pool against a worthless token must not hide an exchange that holds real money.
 */
const MORE: Search[] = [
  ["dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n", 1],
  ["dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN", 1],
  ["LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", 1],
  ["ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY", 1],
  ["REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2", 2],
  ["HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq", 2],
];
/** Each exchange's name in answers. */
const DEX: Record<string, string> = {
  [PUMPSWAP]: "pumpswap",
  [PUMP_FUN]: "pump-fun",
  ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY: "zerofi",
  REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2: "byreal",
  HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq: "pancakeswap-v3-solana",
  dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n: "meteora-dlmm-pro",
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: "meteora-dbc",
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: "raydium-launchlab",
};

/** The exchanges with lists, and Orca's first pools, which its list leaves out: read from Solana when the map of pools names them. */
const LISTED_DEX: Record<string, string> = {
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "raydium",
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: "raydium",
  [RAYDIUM_CLMM]: "raydium-clmm",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "meteora",
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: "meteora-damm-v2",
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "orca",
  "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP": "orca",
};

/** Pyth's price accounts on Solana, and the feed each must carry. */
const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const PYTH: Record<SellMoney, { account: string; feed: string }> = {
  SOL: { account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d" },
  USDC: { account: "Dpw1EAVrSB1ibxiDQyTAW6Zip3J4Btk2x4SgApQCeFbX", feed: "eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a" },
  USDT: { account: "HT2PLQBcG5EiCcNSaMHAjSgd9F98ecpATbk4Sk5oYuM", feed: "2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b" },
};
/** A Pyth price older or wider than this is not used. */
const PYTH_MAX_AGE_S = 10 * 60;
const PYTH_MAX_SPREAD = 0.02;

const MONEY = SOLANA_SELL_MONEY as Record<string, SellMoney>;

/** Past this no amount, price or volume is real, and a sum of a few could stop being a number. */
const ABSURD = 1e30;
const number = (value: unknown): number | null => {
  const parsed = typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : Number.NaN;
  return parsed >= 0 && parsed < ABSURD ? parsed : null;
};
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
/** One bad address would fail a whole read on Solana, so a list's entry with one is skipped. */
const isAddress = (...values: unknown[]): boolean => values.every((value) => typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value));

type TokenName = { symbol: string | null; name: string | null };
/** An account that is, or may be, a pool. */
type FoundAccount = { address: string; account: PoolAccount };
/** One side of a listed pool. */
export type Side = TokenName & { mint: string; balance: number | null; usd: number | null };
export type Listed = { address: string; dex: string; base: Side; quote: Side; /** One base token in quote tokens. */ price: number | null; reserveUsd: number; createdAt: string | null; volume24hUsd: number };

type MeteoraToken = { address?: string; symbol?: string; name?: string; price?: number };
type MeteoraPool = { address?: string; token_x?: MeteoraToken; token_y?: MeteoraToken; token_x_amount?: number; token_y_amount?: number; created_at?: number; tvl?: number; current_price?: number; volume?: { "24h"?: number } };
type RaydiumToken = { address?: string; symbol?: string; name?: string };
type RaydiumPool = { id?: string; programId?: string; mintA?: RaydiumToken; mintB?: RaydiumToken; price?: number; mintAmountA?: number; mintAmountB?: number; tvl?: number; day?: { volume?: number } };
type OrcaToken = { symbol?: string; name?: string; decimals?: number };
type OrcaPool = { address?: string; tokenMintA?: string; tokenMintB?: string; tokenA?: OrcaToken; tokenB?: OrcaToken; price?: string; tokenBalanceA?: string; tokenBalanceB?: string; tvlUsdc?: string; stats?: { "24h"?: { volume?: string } } };

/** Meteora's start dates come from its record of the chain, not from the pool's creator (checked on 120 pools, 26 December 2026). */
export function meteoraPool(dex: string, pool: MeteoraPool): Listed | null {
  if (!isAddress(pool.address, pool.token_x?.address, pool.token_y?.address)) return null;
  const side = (token: MeteoraToken, balance: unknown): Side => ({ mint: token.address!, symbol: text(token.symbol), name: text(token.name), balance: number(balance), usd: number(token.price) });
  const created = number(pool.created_at);
  return {
    address: pool.address!,
    dex,
    base: side(pool.token_x!, pool.token_x_amount),
    quote: side(pool.token_y!, pool.token_y_amount),
    price: number(pool.current_price),
    reserveUsd: number(pool.tvl) ?? 0,
    createdAt: created ? new Date(created).toISOString() : null,
    volume24hUsd: number(pool.volume?.["24h"]) ?? 0,
  };
}

export function raydiumPool(pool: RaydiumPool): Listed | null {
  if (!isAddress(pool.id, pool.mintA?.address, pool.mintB?.address)) return null;
  const side = (token: RaydiumToken, balance: unknown): Side => ({ mint: token.address!, symbol: text(token.symbol), name: text(token.name), balance: number(balance), usd: null });
  return {
    address: pool.id!,
    dex: pool.programId === RAYDIUM_CLMM ? "raydium-clmm" : "raydium",
    base: side(pool.mintA!, pool.mintAmountA),
    quote: side(pool.mintB!, pool.mintAmountB),
    price: number(pool.price),
    reserveUsd: number(pool.tvl) ?? 0,
    createdAt: null,
    volume24hUsd: number(pool.day?.volume) ?? 0,
  };
}

export function orcaPool(pool: OrcaPool): Listed | null {
  if (!isAddress(pool.address, pool.tokenMintA, pool.tokenMintB)) return null;
  const side = (mint: string, token: OrcaToken | undefined, raw: unknown): Side => {
    const units = number(raw);
    const decimals = number(token?.decimals);
    return { mint, symbol: text(token?.symbol), name: text(token?.name), balance: units === null || decimals === null ? null : units / 10 ** decimals, usd: null };
  };
  return {
    address: pool.address!,
    dex: "orca",
    base: side(pool.tokenMintA!, pool.tokenA, pool.tokenBalanceA),
    quote: side(pool.tokenMintB!, pool.tokenB, pool.tokenBalanceB),
    price: number(pool.price),
    reserveUsd: number(pool.tvlUsdc) ?? 0,
    createdAt: null,
    volume24hUsd: number(pool.stats?.["24h"]?.volume) ?? 0,
  };
}

/** A Pyth price account: the price, or null when it is another feed's, unverified, old or too uncertain. */
export function pythPrice(account: { owner: string; bytes: Uint8Array } | null | undefined, feed: string, now: number): number | null {
  // 8 bytes of type, 32 of writer, then 1 for a fully verified price, the feed, price, spread, exponent and time.
  if (!account || account.owner !== PYTH_RECEIVER || account.bytes.length < 101 || account.bytes[40] !== 1) return null;
  if (Buffer.from(account.bytes.subarray(41, 73)).toString("hex") !== feed) return null;
  const view = new DataView(account.bytes.buffer, account.bytes.byteOffset, account.bytes.byteLength);
  const scale = 10 ** view.getInt32(89, true);
  const price = Number(view.getBigInt64(73, true)) * scale;
  const spread = Number(view.getBigUint64(81, true)) * scale;
  const age = now / 1000 - Number(view.getBigInt64(93, true));
  return Number.isFinite(price) && price > 0 && age <= PYTH_MAX_AGE_S && spread <= price * PYTH_MAX_SPREAD ? price : null;
}

/** A token's name and symbol from its Metaplex record: a type byte, two addresses, then each text after its length. */
export function metaplexName(bytes: Uint8Array | undefined): TokenName {
  const none = { symbol: null, name: null };
  if (!bytes || bytes.length < 73) return none;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (at: number) => {
    if (at + 4 > bytes.length) return null;
    const end = at + 4 + view.getUint32(at, true);
    if (end > bytes.length) return null;
    return { value: new TextDecoder().decode(bytes.subarray(at + 4, end)).replace(/\0+$/, "").trim(), end };
  };
  const name = read(65);
  const symbol = name && read(name.end);
  return name && symbol ? { symbol: text(symbol.value), name: text(name.value) } : none;
}

export class ExchangePools implements PoolReader {
  private prices: { at: number; value: Record<SellMoney, number> } | null = null;
  private dayAgo: { at: number; signature: string } | null = null;
  /** Each pool's last reading, for the hour the checker may ask for it again after a list left it out. */
  private readonly recent = new Map<string, { at: number; pool: PoolSnapshot }>();

  constructor(
    private readonly chain: PoolChain,
    private readonly fetchImpl: FetchLike = callFetch,
    private readonly timeoutMs = 8_000,
    private readonly now: () => number = Date.now,
    /** Where each token's pools are, listed ahead of time. Without it every token is searched for. */
    private readonly map: Pick<PoolMap, "of"> | null = null,
  ) {}

  async tokenPools(mint: string, role: "token" | "through" = "token"): Promise<TokenPools> {
    const mapped = this.map?.of(mint) ?? Promise.resolve(null);
    /** Each list: its exchange, its name on the map, and its answer. */
    const sources: [string, string, Promise<Listed[]>][] = [
      ["Meteora", "meteora", this.list(`https://dlmm.datapi.meteora.ag/pools?query=${mint}&page_size=${LIST_SIZE[role]}&sort_by=volume_24h:desc`, (pool) => meteoraPool("meteora", pool as MeteoraPool))],
      ["Meteora", "meteora-damm-v2", this.list(`https://damm-v2.datapi.meteora.ag/pools?query=${mint}&page_size=${LIST_SIZE[role]}&sort_by=volume_24h:desc`, (pool) => meteoraPool("meteora-damm-v2", pool as MeteoraPool))],
      ["Raydium", "raydium", this.list(`https://api-v3.raydium.io/pools/info/mint?mint1=${mint}&poolType=all&poolSortField=volume24h&sortType=desc&pageSize=${LIST_SIZE[role]}&page=1`, (pool) => raydiumPool(pool as RaydiumPool))],
      ["Orca", "orca", this.list(`https://api.orca.so/v2/solana/pools?token=${mint}&size=${LIST_SIZE[role]}&sortBy=volume24h&sortDirection=desc`, (pool) => orcaPool(pool as OrcaPool))],
    ];
    const [prices, onMap, found, ...lists] = await Promise.all([
      this.moneyPrices(),
      mapped,
      settle(mapped.then((known) => this.knownPlaces(mint, role, known))),
      ...sources.map(([, , list]) => settle(list)),
    ]);
    // A list that does not answer is not missed when the map already named that exchange's pools and they were read.
    const missed = sources.flatMap(([exchange, list], index) => (lists[index] || (found && this.mapSpeaksFor(onMap, list)) ? [] : [exchange]));
    const unread = [...new Set(missed.concat(found ? [] : ["PumpSwap"]))];
    if (!found && lists.every((list) => !list)) throw unavailable("No exchange answered.");

    // The list searches by text as well as by address, so a pool that does not hold the token is dropped.
    // A token on the way is only ever sold for money, so its other pools say nothing.
    const useful = (base: string, quote: string) => (base === mint && (role === "token" || quote in MONEY)) || (quote === mint && (role === "token" || base in MONEY));
    const listed = lists.flatMap((list) => list ?? []).filter((pool) => useful(pool.base.mint, pool.quote.mint));
    const names = new Map<string, TokenName>();
    const usd = new Map<string, number>(Object.entries(MONEY).map(([address, money]) => [address, prices[money]]));
    for (const { base, quote } of listed) {
      for (const side of [base, quote]) {
        if (!names.has(side.mint) && side.symbol) names.set(side.mint, side);
        if (!usd.has(side.mint) && side.usd) usd.set(side.mint, side.usd);
      }
    }
    // A token traded only where there are no lists still has its own record of its name.
    if (!names.has(mint) && found) names.set(mint, found.name);

    // A pool both listed and read keeps its listing, for its volume and for what it claims, and what it really holds.
    const read = new Map((found?.pools ?? []).map((pool) => [pool.address, pool]));
    const fromLists = listed.map((pool) => withRead(fromList(pool, mint, usd), read.get(pool.address)));
    const listedNow = new Set(listed.map((pool) => pool.address));
    const pools = [...fromLists, ...(await this.priceFound([...read.values()].filter((pool) => !listedNow.has(pool.address) && useful(pool.baseMint, pool.quoteMint)), fromLists, mint, prices, usd))];
    const kept = busiest(unique(pools), mint, prices).map((pool) => ({ ...pool, name: pool.name || pairName(pool, names) }));
    const own = names.get(mint);
    return { symbol: own?.symbol ?? null, name: own?.name ?? null, pools: await this.prove(kept, mint, prices, PROOF_CALLS[role]), unread };
  }

  /** The smaller exchanges, the launch curves and the largest holders, for a token whose `known` pools cannot carry a usual sale. */
  async morePools(mint: string, known: PoolSnapshot[]): Promise<PoolSnapshot[]> {
    const prices = await this.moneyPrices();
    const usd = new Map<string, number>(Object.entries(MONEY).map(([address, money]) => [address, prices[money]]));
    const curveAddress = programAddress(PUMP_FUN, ["bonding-curve", addressBytes(mint)]);
    // An exchange the map looked through whole within a day has no pool of this token that is old enough to count and not on it.
    const mapped = (await this.map?.of(mint)) ?? null;
    const [searched, held] = await Promise.all([
      this.search(MORE.filter(([program]) => !this.mapSpeaksFor(mapped, program)), mint),
      this.mapSpeaksFor(mapped, PUMPSWAP) ? this.chain.accountHeads([curveAddress]) : this.heldByPools(mint, curveAddress),
    ]);
    const curve = pumpCurve(held.find((entry) => entry.address === curveAddress), mint, prices.SOL);
    // A pool already looked into would only take the place of a new one.
    const seen = new Set(known.map((pool) => pool.address));
    const found = await this.readFound([...searched, ...held].filter((entry) => !seen.has(entry.address)), mint);
    const pools = [...(await this.priceFound(found, [...known, ...(curve ? [curve] : [])], mint, prices, usd)), ...(curve ? [curve] : [])];
    const kept = busiest(unique(pools), mint, prices).map((pool) => ({ ...pool, name: pairName(pool, new Map()) }));
    return this.prove(kept, mint, prices, PROOF_CALLS.more);
  }

  /** Pools by address, as last read within the hour. What they hold now is read from their vaults by the caller. */
  async readPools(addresses: string[], mint: string): Promise<Map<string, PoolSnapshot>> {
    const found = new Map<string, PoolSnapshot>();
    for (const address of addresses) {
      const seen = this.recent.get(address);
      if (seen && this.now() - seen.at <= REMEMBER_MS && (seen.pool.baseMint === mint || seen.pool.quoteMint === mint)) found.set(address, seen.pool);
    }
    return found;
  }

  /** SOL, USDC and USDT in USD from Pyth's accounts on Solana, or from Raydium when Pyth's are not usable. Shared for a minute. */
  async moneyPrices(): Promise<Record<SellMoney, number>> {
    if (this.prices && this.now() - this.prices.at < PRICE_TTL_MS) return this.prices.value;
    const coins = Object.entries(MONEY);
    const accounts = await this.chain.rawAccounts(coins.map(([, money]) => PYTH[money].account)).catch(() => []);
    const value = {} as Record<SellMoney, number>;
    let fallback: Record<string, unknown> | undefined;
    for (const [index, [mint, money]] of coins.entries()) {
      let price = pythPrice(accounts[index], PYTH[money].feed, this.now());
      if (price === null) {
        fallback ??= (await settle(this.raydiumPrices(coins.map(([address]) => address)))) ?? {};
        price = number(fallback[mint]) || null;
      }
      if (price === null) throw unavailable(`No price for ${money}.`);
      value[money] = price;
    }
    this.prices = { at: this.now(), value };
    return value;
  }

  /**
   * Whether the map answers for this exchange: the token is on it, and all the exchange's pools were looked
   * through within a day. A pool made since is under a day old, so it would not count.
   */
  private mapSpeaksFor(mapped: Mapped | null, exchange: string): boolean {
    return mapped !== null && mapped.pools.length > 0 && this.now() / 1000 - (mapped.read[exchange] ?? 0) <= MAP_SPEAKS_FOR_S;
  }

  /**
   * The pools whose addresses are known without a search: the PumpSwap pools pump.fun opened for the token,
   * at the addresses its program gives them, and those on the map. The same call reads the token's own record of its name.
   */
  private async knownPlaces(mint: string, role: "token" | "through", mapped: Mapped | null): Promise<{ pools: PoolSnapshot[]; name: TokenName }> {
    const token = addressBytes(mint);
    const creator = addressBytes(programAddress(PUMP_FUN, ["pool-authority", token]));
    const wanted = PUMP_FUN_MONEY.map((money) => programAddress(PUMPSWAP, ["pool", FIRST_POOL, creator, token, addressBytes(money)]));
    if (role === "token") wanted.push(programAddress(METAPLEX, ["metadata", addressBytes(METAPLEX), token]));
    const onMap = new Map((mapped?.pools ?? []).slice(0, FOUND_KEPT - PUMP_FUN_MONEY.length).map((pool) => [pool.address, pool]));
    const accounts = await this.chain.accountHeads([...new Set([...wanted, ...onMap.keys()])]);
    const record = accounts.find(({ account }) => account.owner === METAPLEX);
    const pools = await this.readFound(accounts, mint, onMap, mapped?.at);
    return { pools, name: metaplexName(record && Buffer.from(record.account.data[0], "base64")) };
  }

  /** What the map adds to a pool that now holds `tokenRaw` of the token: whether it is a day old, and whether its tokens moved within a day. */
  private fromMap(entry: Mapped["pools"][number], mapAt: number, tokenRaw: number): Pick<PoolSnapshot, "dayOld" | "tradedToday"> {
    const dayAgo = (this.now() - DAY_MS) / 1000;
    // The balance changed since the map was made, or between two builds of it: somebody used the pool.
    const moved = entry.movedSince >= dayAgo || (mapAt >= dayAgo && tokenRaw !== entry.tokenRaw);
    return { ...(entry.since > 0 && entry.since <= dayAgo ? { dayOld: true } : {}), ...(moved ? { tradedToday: true } : {}) };
  }

  /**
   * The accounts behind the token's largest holders, where a PumpSwap, Byreal or PancakeSwap pool with real
   * money usually is, and `also` in the same call. Solana's public node does not say who the holders are,
   * but does search PumpSwap, so a developer's copy without a key asks that instead.
   */
  private async heldByPools(mint: string, also: string): Promise<FoundAccount[]> {
    const owners = await settle(this.chain.largestOwners(mint));
    if (owners) return this.chain.accountHeads([also, ...owners]);
    return (await Promise.all([this.search([[PUMPSWAP, 2]], mint), this.chain.accountHeads([also])])).flat();
  }

  /** Every pool of these exchanges that names the token. */
  private async search(exchanges: Search[], mint: string): Promise<FoundAccount[]> {
    const wanted = exchanges.flatMap(([program, places]) => SOLANA_POOL_PROGRAMS[program]!.mints!.slice(0, places).map((offset) => ({ program, offset })));
    return (await Promise.all(wanted.map(({ program, offset }) => this.chain.poolsNaming(program, offset, mint)))).flat();
  }

  /** The pools among these accounts that hold the token, with what their vaults hold. A pool of an exchange that has a list is taken only from the map. */
  private async readFound(accounts: FoundAccount[], mint: string, onMap: ReadonlyMap<string, Mapped["pools"][number]> = new Map(), mapAt = 0): Promise<PoolSnapshot[]> {
    const pools = accounts.filter(({ address, account }) => account.owner in DEX || (onMap.has(address) && account.owner in LISTED_DEX));
    // Anyone can open pools for a token: BONK had 121 on PumpSwap on 26 December 2026, five of them against money.
    // Past what one call reads, those paired with money come first, the largest first, so empty ones cannot crowd out a real one.
    const kept = [...new Map(pools.map(({ address, account }) => [address, { address, account, ...rank(account) }])).values()]
      .sort((a, b) => Number(b.money) - Number(a.money) || b.size - a.size)
      .slice(0, FOUND_KEPT)
      .flatMap(({ address, account }) => {
        const vaults = vaultAddresses(account);
        return vaults ? [{ address, program: account.owner, vaults }] : [];
      });
    const amounts = kept.length > 0 ? await this.chain.tokenAmounts(kept.flatMap((pool) => pool.vaults)) : [];
    return kept.flatMap((pool, index) => {
      const [base, quote] = [amounts[index * 2], amounts[index * 2 + 1]];
      if (!base || !quote || (base.mint !== mint && quote.mint !== mint)) return [];
      const own = base.mint === mint ? 0 : 1;
      const entry = onMap.get(pool.address);
      return [
        {
          ...fromSolana(pool.address, (DEX[pool.program] ?? LISTED_DEX[pool.program])!, { mint: base.mint, balance: base.amount }, { mint: quote.mint, balance: quote.amount }),
          tokenVault: pool.vaults[own],
          ...(entry ? this.fromMap(entry, mapAt, [base, quote][own]!.raw) : {}),
        },
      ];
    });
  }

  /**
   * The listed size of pools found on Solana, which give amounts and no prices. A pool against a token
   * no list has priced is sized by this token's own price, known from its deepest priced pool; only when
   * that is missing too is Raydium asked. A pool still without a price says so, and is followed all the same.
   */
  private async priceFound(found: PoolSnapshot[], others: PoolSnapshot[], mint: string, prices: Record<SellMoney, number>, usd: Map<string, number>): Promise<PoolSnapshot[]> {
    const deepest = [...others, ...found.map((pool) => priced(pool, mint, usd))]
      .filter((pool) => pool.tokenPriceUsd)
      .sort((a, b) => moneySize(b, mint, prices) - moneySize(a, mint, prices))[0];
    if (deepest) usd.set(mint, deepest.tokenPriceUsd!);
    const unknown = [...new Set(found.map((pool) => (pool.baseMint === mint ? pool.quoteMint : pool.baseMint)).filter((other) => !usd.has(other)))];
    if (!usd.has(mint) && unknown.length > 0) {
      const listed = await settle(this.raydiumPrices(unknown));
      for (const other of unknown) if (number(listed?.[other])) usd.set(other, number(listed![other])!);
    }
    return found.map((pool) => priced(pool, mint, usd));
  }

  private async raydiumPrices(mints: string[]): Promise<Record<string, unknown>> {
    return (await this.get<{ data?: Record<string, unknown> }>(`https://api-v3.raydium.io/mint/price?mints=${mints.join(",")}`))?.data ?? {};
  }

  /**
   * Whether each pool was in use a day ago, and traded since, asked of Solana where the exchange does not
   * say: the biggest paired with money first, until the calls run out. A pool left over is marked as too small to look into.
   */
  private async prove(pools: PoolSnapshot[], mint: string, prices: Record<SellMoney, number>, calls: number): Promise<PoolSnapshot[]> {
    const open = pools.filter((pool) => this.questions(pool) > 0 && moneySize(pool, mint, prices) > 0).sort((a, b) => moneySize(b, mint, prices) - moneySize(a, mint, prices));
    const [money, through] = [open.filter((pool) => paysMoney(pool, mint)), open.filter((pool) => !paysMoney(pool, mint))];
    const looked = new Map<PoolSnapshot, PoolSnapshot>();
    let left = calls;
    const nextInLine = (): PoolSnapshot[] => {
      const line: PoolSnapshot[] = [];
      let free = left;
      const take = (queue: PoolSnapshot[], keep: number) => {
        for (const pool of queue) {
          if (looked.has(pool) || line.includes(pool)) continue;
          if (this.questions(pool) > free - keep) break;
          free -= this.questions(pool);
          line.push(pool);
        }
      };
      take(money, through[0] && !looked.has(through[0]) ? PROOF_CALLS_THROUGH : 0);
      take(through, 0);
      take(money, 0);
      return line;
    };
    // Shared inside this one answer only, so no request waits on another's I/O.
    let marker: Promise<string> | undefined;
    const dayAgo = () => (marker ??= this.aDayAgo());
    // A quiet pool answers both questions in one call. What that saves goes to the next pools in line.
    for (let line = nextInLine(); line.length > 0; line = nextInLine()) {
      const answers = await Promise.all(line.map((pool) => this.look(pool, dayAgo)));
      for (const [index, answer] of answers.entries()) {
        left -= answer.calls;
        looked.set(line[index]!, answer.pool);
      }
    }
    const proven = pools.map((pool): PoolSnapshot => {
      if (looked.has(pool)) return looked.get(pool)!;
      return { ...pool, ...(pool.createdAt === null && !this.isAgeless(pool) ? { dayOld: true } : {}), ...(open.includes(pool) ? { tooSmall: true } : {}) };
    });
    for (const pool of proven) {
      this.recent.delete(pool.address);
      this.recent.set(pool.address, { at: this.now(), pool });
    }
    while (this.recent.size > REMEMBERED_POOLS) this.recent.delete(this.recent.keys().next().value!);
    return proven;
  }

  /** No start date from the exchange, and not yet found to be a day old. A pool once found so stays that way. */
  private isAgeless(pool: PoolSnapshot): boolean {
    return pool.createdAt === null && !pool.dayOld && !this.recent.get(pool.address)?.pool.dayOld;
  }

  /** The most calls it can take to know the pool's age and whether it trades. */
  private questions(pool: PoolSnapshot): number {
    return Number(this.isAgeless(pool)) + Number(needsTrades(pool));
  }

  private async look(pool: PoolSnapshot, dayAgo: () => Promise<string>): Promise<{ pool: PoolSnapshot; calls: number }> {
    const since = (this.now() - DAY_MS) / 1000;
    let dayOld = pool.createdAt !== null ? undefined : this.isAgeless(pool) ? undefined : true;
    const answer = { ...pool };
    let calls = 0;
    if (needsTrades(pool)) {
      calls += 1;
      // The account is as old as the pool, so its records answer both questions.
      const { last, oldest, all } = await this.chain.records(pool.tokenVault ?? pool.address);
      answer.tradedToday = last !== null && last >= since;
      if (oldest !== null && dayOld === undefined) dayOld = oldest <= since ? true : all ? false : undefined;
    }
    if (pool.createdAt === null && dayOld === undefined) {
      calls += 1;
      dayOld = await this.chain.usedBefore(pool.address, await dayAgo());
    }
    return { pool: dayOld === undefined ? answer : { ...answer, dayOld }, calls };
  }

  private async aDayAgo(): Promise<string> {
    if (!this.dayAgo || this.now() - this.dayAgo.at > DAY_AGO_TTL_MS) {
      const { signature } = await this.chain.transactionADayAgo(this.now());
      this.dayAgo = { at: this.now(), signature };
    }
    return this.dayAgo.signature;
  }

  private async list(url: string, read: (pool: unknown) => Listed | null): Promise<Listed[]> {
    const body = await this.get<{ data?: unknown[] | { data?: unknown[] } }>(url);
    const rows = Array.isArray(body?.data) ? body.data : body?.data?.data;
    if (!Array.isArray(rows)) throw new Error("no list");
    return rows.map(read).filter((pool): pool is Listed => pool !== null);
  }

  /** A GET that throws unless it is answered with JSON. Failures are logged by host, for the exchange's outage to be seen. */
  private async get<T>(url: string): Promise<T | null> {
    const { host } = new URL(url);
    try {
      const response = await this.fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(this.timeoutMs) });
      if (!response.ok) throw new Error(`status ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      console.error(JSON.stringify({ level: "error", msg: "pool_list_failed", host, error: String(error).slice(0, 160) }));
      throw error;
    }
  }
}

const unavailable = (what: string) => new ApiError(503, "pool_data_unavailable", `${what} Try again in a minute.`);
/** The answer, or null when it failed. */
const settle = <T>(promise: Promise<T>): Promise<T | null> => promise.catch(() => null);

const MONEY_BYTES = Object.keys(MONEY).map((mint) => Buffer.from(addressBytes(mint)));

/**
 * Whether a pool account found on Solana names SOL, USDC or USDT as one of its tokens, and the size it records
 * (0 where unknown). On the raw bytes: a token can have hundreds of pools, and naming each address is slow.
 */
function rank(account: PoolAccount): { money: boolean; size: number } {
  const bytes = Buffer.from(account.data[0], "base64");
  const { mints = [], size } = SOLANA_POOL_PROGRAMS[account.owner]!;
  return {
    money: mints.some((offset) => MONEY_BYTES.some((mint) => mint.equals(bytes.subarray(offset, offset + ADDRESS_BYTES)))),
    size: size !== undefined && bytes.length >= size + 8 ? Number(bytes.readBigUInt64LE(size)) : 0,
  };
}

function unique(pools: PoolSnapshot[]): PoolSnapshot[] {
  return [...new Map(pools.map((pool) => [pool.address, pool])).values()];
}

/** The most a seller could take out of the pool, in USD, as listed: its money, or half its listing when it is paired with another token. A pool nobody has priced comes last, not nowhere. */
function moneySize(pool: PoolSnapshot, mint: string, prices: Record<SellMoney, number>): number {
  if (pool.unpriced) return Number.MIN_VALUE;
  const tokenIsBase = pool.baseMint === mint;
  const money = MONEY[tokenIsBase ? pool.quoteMint : pool.baseMint];
  const balance = tokenIsBase ? pool.quoteBalance : pool.baseBalance;
  return money ? (balance ?? 0) * prices[money] : pool.reserveUsd / 2;
}

/** Neither a volume from a list nor a sign of use from the map. */
const needsTrades = (pool: PoolSnapshot): boolean => pool.volume24hUsd === null && !pool.tradedToday;

/** A listed pool with what its own accounts hold, when they were read. */
function withRead(listed: PoolSnapshot, read: PoolSnapshot | undefined): PoolSnapshot {
  if (!read) return listed;
  const held = { ...read.held };
  return { ...listed, baseBalance: listed.baseBalance ?? held[listed.baseMint] ?? null, quoteBalance: listed.quoteBalance ?? held[listed.quoteMint] ?? null, held, ...(read.dayOld ? { dayOld: true } : {}) };
}

const paysMoney = (pool: PoolSnapshot, mint: string) => (pool.baseMint === mint ? pool.quoteMint : pool.baseMint) in MONEY;

/** The pools worth keeping: those people trade in, the most money first, then the rest while there is room. */
function busiest(pools: PoolSnapshot[], mint: string, prices: Record<SellMoney, number>): PoolSnapshot[] {
  const active = (pool: PoolSnapshot) => pool.volume24hUsd !== 0;
  const sorted = [...pools].sort((a, b) => Number(active(b)) - Number(active(a)) || moneySize(b, mint, prices) - moneySize(a, mint, prices));
  const through = sorted.filter((pool) => !paysMoney(pool, mint)).slice(0, THROUGH_KEPT);
  return sorted.filter((pool) => paysMoney(pool, mint) || through.includes(pool)).slice(0, POOLS_KEPT);
}

function pairName(pool: PoolSnapshot, names: Map<string, TokenName>): string {
  const label = (mint: string) => MONEY[mint] ?? names.get(mint)?.symbol ?? `${mint.slice(0, 4)}…`;
  return `${label(pool.baseMint)} / ${label(pool.quoteMint)}`;
}

/** This token's price in USD from the pool's own: one base token in quote tokens. */
function tokenUsd(price: number | null, base: string, quote: string, mint: string, usd: Map<string, number>): number | null {
  const other = usd.get(base === mint ? quote : base);
  if (!price || other === undefined) return null;
  return base === mint ? price * other : other / price;
}

function fromList(pool: Listed, mint: string, usd: Map<string, number>): PoolSnapshot {
  const { base, quote } = pool;
  return {
    address: pool.address,
    dex: pool.dex,
    name: `${MONEY[base.mint] ?? base.symbol ?? "?"} / ${MONEY[quote.mint] ?? quote.symbol ?? "?"}`,
    baseMint: base.mint,
    quoteMint: quote.mint,
    baseBalance: base.balance,
    quoteBalance: quote.balance,
    reserveUsd: pool.reserveUsd,
    tokenPriceUsd: tokenUsd(pool.price, base.mint, quote.mint, mint, usd),
    createdAt: pool.createdAt,
    buys24h: null,
    sells24h: null,
    volume24hUsd: pool.volume24hUsd,
  };
}

/** The token's pump.fun curve, which keeps its SOL in its own account; null when it has none. */
function pumpCurve(found: FoundAccount | undefined, mint: string, solUsd: number): PoolSnapshot | null {
  if (!found || found.account.owner !== PUMP_FUN) return null;
  const bytes = Buffer.from(found.account.data[0], "base64");
  if (bytes.length < 49) return null;
  const units = (at: number, decimals: number) => Number(bytes.readBigUInt64LE(at)) / 10 ** decimals;
  const [virtualTokens, virtualSol, tokens, sol] = [units(8, 6), units(16, 9), units(24, 6), units(32, 9)];
  return {
    ...fromSolana(found.address, DEX[PUMP_FUN]!, { mint, balance: tokens }, { mint: WSOL_MINT, balance: sol }),
    held: nativeHoldings(found.account) ?? {},
    reserveUsd: 2 * sol * solUsd,
    tokenPriceUsd: virtualTokens > 0 ? (virtualSol / virtualTokens) * solUsd : null,
  };
}

/** A pool found on Solana: its vaults are what it holds, so there is no listing to compare them with. */
function fromSolana(address: string, dex: string, base: { mint: string; balance: number }, quote: { mint: string; balance: number }): PoolSnapshot {
  return {
    address,
    dex,
    name: "",
    baseMint: base.mint,
    quoteMint: quote.mint,
    baseBalance: base.balance,
    quoteBalance: quote.balance,
    held: { [base.mint]: base.balance, [quote.mint]: quote.balance },
    reserveUsd: 0,
    tokenPriceUsd: null,
    createdAt: null,
    buys24h: null,
    sells24h: null,
    volume24hUsd: null,
  };
}

/** The size and price of a pool found on Solana. Only PumpSwap's is a plain product of its two sides; a range or a curve prices otherwise. */
function priced(pool: PoolSnapshot, mint: string, usd: Map<string, number>): PoolSnapshot {
  const other = pool.baseMint === mint ? { mint: pool.quoteMint, balance: pool.quoteBalance } : { mint: pool.baseMint, balance: pool.baseBalance };
  const plain = pool.dex === DEX[PUMPSWAP] && pool.baseBalance && pool.quoteBalance ? pool.quoteBalance / pool.baseBalance : null;
  const own = (pool.baseMint === mint ? pool.baseBalance : pool.quoteBalance) ?? 0;
  const [otherUsd, ownUsd] = [usd.get(other.mint), usd.get(mint)];
  const side = otherUsd !== undefined ? (other.balance ?? 0) * otherUsd : ownUsd !== undefined ? own * ownUsd : 0;
  const unpriced = otherUsd === undefined && ownUsd === undefined && (other.balance ?? 0) > 0;
  return { ...pool, reserveUsd: 2 * side, tokenPriceUsd: tokenUsd(plain, pool.baseMint, pool.quoteMint, mint, usd), ...(unpriced ? { unpriced } : {}) };
}
