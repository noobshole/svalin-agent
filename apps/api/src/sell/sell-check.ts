/**
 * The Solana sell check: reads a token's mint from Solana, its pools and their real balances from
 * CoinGecko, and hands them to the pure rules in engine.ts.
 */
import { SOLANA_SELL_MONEY } from "@svalin-agent/shared";

import type { PoolReader } from "./coingecko.js";
import type { SellInputs } from "./engine.js";
import { mintFacts, type ParsedMintAccount } from "./mint.js";

export interface MintReader {
  /** The mint account as `getAccountInfo` (jsonParsed) returns it, and the slot it was read at. */
  readMint(mint: string): Promise<{ slot: number; account: ParsedMintAccount | null }>;
}

const MONEY = new Set(Object.keys(SOLANA_SELL_MONEY));

export class SolanaSellChecker {
  constructor(
    private readonly pools: PoolReader,
    private readonly mints: MintReader,
    private readonly now: () => number = Date.now,
  ) {}

  /** Everything the rules need, read once; engine.ts's assessSale turns it into an answer for any sale size. */
  async read(mint: string): Promise<SellInputs> {
    // The mint first: a wallet or a program address never costs a CoinGecko call.
    const read = await this.mints.readMint(mint);
    const facts = mintFacts(read.account, read.slot);

    const [listed, moneyPrices] = await Promise.all([this.pools.tokenPools(mint), this.pools.moneyPrices()]);
    // Balances are read only for pools with SOL, USDC or USDT on the other side: no other pool can count.
    const withMoney = listed.pools.filter((pool) => {
      const other = pool.baseMint === mint ? pool.quoteMint : pool.baseMint;
      return other !== mint && MONEY.has(other);
    });
    const balances = withMoney.length > 0 ? await this.pools.balances(withMoney.map((pool) => pool.address)) : new Map();
    const poolsAt = new Date(this.now()).toISOString();

    return {
      mint,
      symbol: listed.symbol,
      name: listed.name,
      pools: listed.pools.map((pool) => {
        const balance = balances.get(pool.address);
        return balance ? { ...pool, baseBalance: balance.base, quoteBalance: balance.quote } : pool;
      }),
      moneyPrices,
      mintFacts: facts,
      poolsAt,
      now: this.now(),
    };
  }
}
