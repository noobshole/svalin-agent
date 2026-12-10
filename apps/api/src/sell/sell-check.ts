/**
 * The Solana sell check: reads a token's mint from Solana, its pools and their real balances from
 * CoinGecko, and hands them to the pure rules in engine.ts.
 */
import { SOLANA_SELL_MONEY } from "@svalin-agent/shared";

import type { PoolReader } from "./coingecko.js";
import type { PoolSnapshot, SellInputs } from "./engine.js";
import { mintFacts, type ParsedMintAccount } from "./mint.js";

export interface MintReader {
  /** The mint account as `getAccountInfo` (jsonParsed) returns it, and the slot it was read at. */
  readMint(mint: string): Promise<{ slot: number; account: ParsedMintAccount | null }>;
}

const MONEY = new Set(Object.keys(SOLANA_SELL_MONEY));

/** How long a pool CoinGecko listed for a token is still read after the list leaves it out. */
export const POOL_MEMORY_MS = 60 * 60_000;
/** Remembered pools read per answer, the most recently listed first: with up to 20 listed pools, one balance read covers them. */
export const REMEMBERED_PER_ANSWER = 10;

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
  constructor(
    private readonly pools: PoolReader,
    private readonly mints: MintReader,
    private readonly now: () => number = Date.now,
    private readonly memory = new PoolMemory(),
  ) {}

  /** Everything the rules need, read once; engine.ts's assessSale turns it into an answer for any sale size. */
  async read(mint: string): Promise<SellInputs> {
    // The mint first: a wallet or a program address never costs a CoinGecko call.
    const read = await this.mints.readMint(mint);
    const facts = mintFacts(read.account, read.slot);

    const [listed, moneyPrices] = await Promise.all([this.pools.tokenPools(mint), this.pools.moneyPrices()]);
    const now = this.now();
    const listedNow = new Set(listed.pools.map((pool) => pool.address));
    const remembered = this.memory
      .recall(mint, now)
      .filter((address) => !listedNow.has(address))
      .slice(-REMEMBERED_PER_ANSWER);
    // Balances are read only for pools with SOL, USDC or USDT on the other side: no other pool can count.
    // Remembered pools ride along in the same call, so remembering costs no extra call.
    const withMoney = listed.pools.filter((pool) => {
      const other = pool.baseMint === mint ? pool.quoteMint : pool.baseMint;
      return other !== mint && MONEY.has(other);
    });
    const toRead = [...withMoney.map((pool) => pool.address), ...remembered];
    const byAddress = toRead.length > 0 ? await this.pools.readPools(toRead, mint) : new Map<string, PoolSnapshot>();
    this.memory.note(mint, [...listedNow], now);
    const poolsAt = new Date(now).toISOString();

    return {
      mint,
      symbol: listed.symbol,
      name: listed.name,
      pools: [
        ...listed.pools.map((pool) => {
          const fresh = byAddress.get(pool.address);
          return fresh ? { ...pool, baseBalance: fresh.baseBalance, quoteBalance: fresh.quoteBalance } : pool;
        }),
        // A remembered pool counts only if CoinGecko still knows it and it still holds this token.
        ...remembered.flatMap((address) => {
          const pool = byAddress.get(address);
          return pool && (pool.baseMint === mint || pool.quoteMint === mint) ? [{ ...pool, remembered: true }] : [];
        }),
      ],
      moneyPrices,
      mintFacts: facts,
      poolsAt,
      now,
    };
  }
}
