/**
 * The Solana sell check: reads a token's mint from Solana, its pools from the exchanges or from
 * CoinGecko, what those pools' own vaults hold from Solana again, and hands them to the pure rules in
 * engine.ts.
 */
import { SOLANA_SELL_MONEY } from "@svalin-agent/shared";

import { ApiError } from "../lib/errors.js";
import { TtlCache } from "../lib/ttl-cache.js";
import type { PoolReader, TokenPools } from "./coingecko.js";
import { activity, assessPool, DEFAULT_SALE_USD, EXIT_COSTLY_SHARE, feeProceeds, otherSide, tradedToday, type PoolSnapshot, type SellInputs, type ThroughToken } from "./engine.js";
import { mintFacts, mintName, type ParsedMintAccount } from "./mint.js";
import type { PoolHoldings, VaultReader } from "./vaults.js";

export interface MintReader {
  /** The mint account as `getAccountInfo` (jsonParsed) returns it, and the slot it was read at. */
  readMint(mint: string): Promise<{ slot: number; account: ParsedMintAccount | null }>;
}

const MONEY = new Set(Object.keys(SOLANA_SELL_MONEY));

/** How long a pool listed for a token is still read after the list leaves it out. */
export const POOL_MEMORY_MS = 60 * 60_000;
/** Remembered pools read per answer, the most recently listed first: with up to 20 listed pools, one balance read covers them. */
export const REMEMBERED_PER_ANSWER = 10;

/**
 * Many new tokens trade against another token instead of SOL (13 Dec 2026: XMAS against AMZNx, 38,617
 * sales in a day). The tokens a sale could pass through are read too, one step and no further:
 * the two its pools trade against most, when those pools list enough to change the answer.
 */
export const THROUGH_TOKENS = 2;
/** A pool listing less than this is not worth following. */
export const THROUGH_FLOOR_USD = 1_000;
/** Nor is a token whose pools could add less than this share to the money already counted. */
export const THROUGH_SHARE = 0.05;
/** A token passed through is read once a minute, however many tokens are paired with it. */
const THROUGH_TTL_MS = 60_000;

/**
 * The pools CoinGecko listed for each token in the last hour. Its list now and then leaves a pool out
 * for a while (9 Dec 2026: a fake USDT's biggest pool, for about 80 minutes), which would swing the
 * answer for no reason. A remembered pool is read again by its address, with fresh numbers, and the
 * answer marks it. Kept in memory, so each running copy of the API remembers on its own; bounded so
 * it cannot grow without limit.
 */
export class PoolMemory {
  private readonly byMint = new Map<string, Map<string, number>>();

  constructor(
    private readonly keepMs = POOL_MEMORY_MS,
    private readonly maxTokens = 500,
    private readonly maxPoolsPerToken = 60,
  ) {}

  /** Addresses listed for the token within `keepMs` of `now`, the least recently listed first. */
  recall(mint: string, now: number): string[] {
    const seen = this.byMint.get(mint);
    if (!seen) return [];
    for (const [address, at] of seen) if (now - at > this.keepMs) seen.delete(address);
    return [...seen.keys()];
  }

  /** The addresses the list gave just now. The token moves to the newest end, so the oldest token is forgotten first. */
  note(mint: string, addresses: string[], now: number): void {
    const seen = this.byMint.get(mint) ?? new Map<string, number>();
    this.byMint.delete(mint);
    for (const address of addresses) {
      seen.delete(address);
      seen.set(address, now);
    }
    while (seen.size > this.maxPoolsPerToken) seen.delete(seen.keys().next().value!);
    this.byMint.set(mint, seen);
    while (this.byMint.size > this.maxTokens) this.byMint.delete(this.byMint.keys().next().value!);
  }
}

export class SolanaSellChecker {
  private readonly passed: TtlCache<ThroughToken | null>;

  constructor(
    private readonly pools: PoolReader,
    private readonly chain: MintReader & VaultReader,
    private readonly now: () => number = Date.now,
    private readonly memory = new PoolMemory(),
    private readonly poolsFrom: NonNullable<SellInputs["poolsFrom"]> = "coingecko",
  ) {
    this.passed = new TtlCache(THROUGH_TTL_MS, 200, now);
  }

  /** Everything the rules need, read once; engine.ts's assessSale turns it into an answer for any sale size. */
  async read(mint: string): Promise<SellInputs> {
    // The mint first: a wallet or a program address never costs a CoinGecko call.
    const read = await this.chain.readMint(mint);
    const facts = mintFacts(read.account, read.slot);

    const now = this.now();
    const [listed, moneyPrices] = await Promise.all([this.poolsOf(mint, now, "token", worthFollowing), this.pools.moneyPrices()]);
    const counted = (pools: PoolSnapshot[]) =>
      pools.reduce((sum, pool) => {
        const assessed = assessPool(pool, mint, moneyPrices, now);
        return assessed.counted ? sum + assessed.realMoneyUsd : sum;
      }, 0);
    const short = (moneyUsd: number) => feeProceeds(moneyUsd, DEFAULT_SALE_USD, facts.transferFeePct / 100) < DEFAULT_SALE_USD * EXIT_COSTLY_SHARE;

    const pools = listed.pools;
    // Asking each exchange takes more calls per token than one aggregator, so that reader follows one token.
    const follow = this.pools.morePools ? 1 : THROUGH_TOKENS;
    if (this.pools.morePools && short(counted(pools))) {
      const known = new Set(pools.map((pool) => pool.address));
      pools.push(...(await this.pools.morePools(mint)).filter((pool) => !known.has(pool.address)));
    }
    const countedUsd = counted(pools);
    const needed = short(countedUsd);
    // A missing exchange matters only when the sale needs it: then a "block" could be its outage, not the token's fault.
    if (needed && listed.unread.length > 0) throw unread(listed.unread);
    const followed = await Promise.all(tokensToFollow(pools, mint, countedUsd).slice(0, follow).map((other) => this.readThrough(other, needed)));

    const own = mintName(read.account);
    return {
      mint,
      symbol: listed.symbol ?? own.symbol,
      name: listed.name ?? own.name,
      pools,
      through: followed.filter((token) => token !== null),
      moneyPrices,
      mintFacts: facts,
      poolsAt: new Date(now).toISOString(),
      now,
      poolsFrom: this.poolsFrom,
    };
  }

  /**
   * A token on the way: its mint and the pools it has with money. Null when Solana says it is not a token.
   * Only finished readings are shared: on Cloudflare Workers one request must not wait on another's I/O.
   */
  private async readThrough(mint: string, needed: boolean): Promise<ThroughToken | null> {
    const known = this.passed.get(mint);
    if (known !== undefined) return known;
    try {
      const read = await this.chain.readMint(mint);
      const facts = mintFacts(read.account, read.slot);
      const { symbol, pools, unread: missing } = await this.poolsOf(mint, this.now(), "through");
      if (missing.length > 0) throw unread(missing);
      const token = { mint, symbol: symbol ?? mintName(read.account).symbol, pools, mintFacts: facts };
      this.passed.set(mint, token);
      return token;
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        this.passed.set(mint, null);
        return null;
      }
      // An outage fails the answer only when the usual sale needs this token: then leaving it out would
      // call the sale worse than it is. A token with enough money of its own is answered without it.
      if (needed) throw error;
      return null;
    }
  }

  /** The token's listed pools, plus the ones remembered from the last hour, with balances for those that could count. */
  private async poolsOf(mint: string, now: number, role: "token" | "through", alsoRead: (pool: PoolSnapshot) => boolean = () => false): Promise<Required<TokenPools>> {
    const listed = await this.pools.tokenPools(mint, role);
    const listedNow = new Set(listed.pools.map((pool) => pool.address));
    const remembered = this.memory
      .recall(mint, now)
      .filter((address) => !listedNow.has(address))
      .slice(-REMEMBERED_PER_ANSWER);
    // Remembered pools ride along in the same call, so remembering costs no extra call.
    const couldCount = listed.pools.filter((pool) => {
      const other = otherSide(pool, mint).mint;
      // A pool found on Solana came with what its vaults hold.
      return pool.held === undefined && other !== mint && (MONEY.has(other) || alsoRead(pool));
    });
    const toRead = [...couldCount.map((pool) => pool.address), ...remembered];
    const [byAddress, held] =
      toRead.length > 0
        ? await Promise.all([this.pools.readPools(toRead, mint), this.chain.readVaults(toRead)])
        : [new Map<string, PoolSnapshot>(), new Map<string, PoolHoldings | null>()];
    this.memory.note(mint, [...listedNow], now);

    const pools: PoolSnapshot[] = [
      ...listed.pools.map((pool) => {
        const fresh = byAddress.get(pool.address);
        return fresh ? { ...pool, baseBalance: fresh.baseBalance, quoteBalance: fresh.quoteBalance, held: held.get(pool.address) } : pool;
      }),
      // A remembered pool counts only if it can still be read and still holds this token.
      ...remembered.flatMap((address) => {
        const pool = byAddress.get(address);
        return pool && (pool.baseMint === mint || pool.quoteMint === mint) ? [{ ...pool, held: held.get(address), remembered: true }] : [];
      }),
    ];
    return { symbol: listed.symbol, name: listed.name, pools, unread: listed.unread ?? [] };
  }
}

const unread = (exchanges: string[]) =>
  new ApiError(503, "pool_data_unavailable", `${exchanges.join(" and ")} did not answer, and the token's other pools are too small to judge it by. Try again in a minute.`);

/** A pool without money is worth a closer look when it lists something and people trade in it. */
const worthFollowing = (pool: PoolSnapshot) => (pool.unpriced || pool.reserveUsd >= THROUGH_FLOOR_USD) && tradedToday(pool);

/** The other tokens worth reading, the most traded against first: trades cost money to fake, a listed size does not. */
function tokensToFollow(pools: PoolSnapshot[], mint: string, countedUsd: number): string[] {
  const others = new Map<string, { listedUsd: number; trades: number }>();
  for (const pool of pools) {
    const other = otherSide(pool, mint).mint;
    if (!other || other === mint || MONEY.has(other) || !worthFollowing(pool)) continue;
    const seen = others.get(other) ?? { listedUsd: 0, trades: 0 };
    others.set(other, { listedUsd: seen.listedUsd + pool.reserveUsd, trades: seen.trades + activity(pool) });
  }
  return [...others]
    // The whole listing, not half: a concentrated pool can hold only the other token.
    .filter(([, { listedUsd }]) => listedUsd >= THROUGH_SHARE * countedUsd)
    .sort(([, a], [, b]) => b.trades - a.trades || b.listedUsd - a.listedUsd)
    .slice(0, THROUGH_TOKENS)
    .map(([other]) => other);
}
