/**
 * Reads a Solana token's pools from CoinGecko's onchain API (GeckoTerminal). With an API key it
 * calls CoinGecko's keyed API, without one GeckoTerminal's public API (fine on this PC, often
 * refused from Cloudflare). exchange-pools.ts reads the same pools without it, and nothing outside this
 * file depends on CoinGecko's shapes.
 */
import { SOLANA_SELL_MONEY, type SellMoney } from "@svalin-agent/shared";

import { ApiError } from "../lib/errors.js";
import { callFetch } from "../lib/fetch.js";
import type { PoolSnapshot } from "./engine.js";

type FetchLike = typeof fetch;

/**
 * Only the first page of a token's pools is read: its 20 busiest. Checked 10 Dec 2026, a second page
 * added about 5% more real money for JUP, and for PYUSD only pools nobody had traded in a day,
 * listing $313M between them, which would have made a real dollar coin look faked.
 * The multi-pool call takes up to 30 addresses.
 */
const MULTI_POOL_LIMIT = 30;
const MONEY_PRICE_TTL_MS = 60_000;

type Relationship = { data?: { id?: string } | null };
type RawPool = {
  attributes?: {
    address?: string;
    name?: string;
    reserve_in_usd?: string | null;
    pool_created_at?: string | null;
    token_price_usd?: string | null;
    base_token_price_usd?: string | null;
    quote_token_price_usd?: string | null;
    base_token_balance?: string | null;
    quote_token_balance?: string | null;
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: { base_token?: Relationship; quote_token?: Relationship; dex?: Relationship };
};
type RawIncluded = { id?: string; type?: string; attributes?: { address?: string; symbol?: string; name?: string } };

export type TokenPools = {
  symbol: string | null;
  name: string | null;
  pools: PoolSnapshot[];
  /** Exchanges that did not answer, so their pools are missing. */
  unread?: string[];
};

export interface PoolReader {
  /** The token's pools. `through` asks less, for a token another one is only sold through. */
  tokenPools(mint: string, role?: "token" | "through"): Promise<TokenPools>;
  /** Pools beyond the `known` ones that take more calls to find, for a token whose first pools cannot carry a usual sale. */
  morePools?(mint: string, known: PoolSnapshot[]): Promise<PoolSnapshot[]>;
  /** Pools by address, read fresh with both sides' balances, as seen from the token `mint`. */
  readPools(addresses: string[], mint: string): Promise<Map<string, PoolSnapshot>>;
  moneyPrices(): Promise<Record<SellMoney, number>>;
}

const number = (value: unknown): number | null => {
  const parsed = typeof value === "string" || typeof value === "number" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};
/** A price above zero, or null. */
const positive = (value: unknown): number | null => {
  const parsed = number(value);
  return parsed !== null && parsed > 0 ? parsed : null;
};
/** CoinGecko ids look like `solana_<address>`. */
const idAddress = (relationship: Relationship | undefined) => relationship?.data?.id?.replace(/^solana_/, "") ?? "";

export class CoinGeckoPools implements PoolReader {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private prices: { at: number; value: Record<SellMoney, number> } | null = null;

  constructor(
    apiKey: string | undefined,
    private readonly fetchImpl: FetchLike = callFetch,
    private readonly timeoutMs = 10_000,
    private readonly now: () => number = Date.now,
    private readonly retryDelayMs = 1_500,
  ) {
    this.baseUrl = apiKey ? "https://pro-api.coingecko.com/api/v3/onchain" : "https://api.geckoterminal.com/api/v2";
    this.headers = { Accept: "application/json", ...(apiKey ? { "x-cg-pro-api-key": apiKey } : {}) };
  }

  async tokenPools(mint: string): Promise<TokenPools> {
    const body = await this.get<{ data?: RawPool[]; included?: RawIncluded[] }>(
      `/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1&include=base_token,quote_token,dex`,
      true,
    );
    const token = body?.included?.find((entry) => entry.type === "token" && entry.attributes?.address === mint)?.attributes;
    const pools = (body?.data ?? []).map((pool) => this.snapshot(pool, mint)).filter((pool): pool is PoolSnapshot => pool !== null);
    return { symbol: token?.symbol ?? null, name: token?.name ?? null, pools };
  }

  async readPools(addresses: string[], mint: string): Promise<Map<string, PoolSnapshot>> {
    const found = new Map<string, PoolSnapshot>();
    for (let start = 0; start < addresses.length; start += MULTI_POOL_LIMIT) {
      const batch = addresses.slice(start, start + MULTI_POOL_LIMIT).map(encodeURIComponent).join(",");
      const body = await this.get<{ data?: RawPool[] }>(`/networks/solana/pools/multi/${batch}?include_composition=true`);
      for (const raw of body?.data ?? []) {
        const pool = this.snapshot(raw, mint);
        if (pool) found.set(pool.address, pool);
      }
    }
    return found;
  }

  /** SOL, USDC and USDT in USD, shared by every answer for a minute. */
  async moneyPrices(): Promise<Record<SellMoney, number>> {
    if (this.prices && this.now() - this.prices.at < MONEY_PRICE_TTL_MS) return this.prices.value;
    const mints = Object.keys(SOLANA_SELL_MONEY);
    const body = await this.get<{ data?: { attributes?: { token_prices?: Record<string, string> } } }>(
      `/simple/networks/solana/token_price/${mints.join(",")}`,
    );
    const listed = body?.data?.attributes?.token_prices ?? {};
    const value = {} as Record<SellMoney, number>;
    for (const [mint, money] of Object.entries(SOLANA_SELL_MONEY)) {
      // The price call can leave one coin out while that coin's own page still has its price (USDC
      // on 16 Dec 2026), so a missing price is asked for once on its own before the answer fails.
      const price = positive(listed[mint]) ?? (await this.tokenPrice(mint));
      if (price === null) {
        throw new ApiError(503, "pool_data_unavailable", `CoinGecko gave no price for ${money}. Try again in a minute.`);
      }
      value[money] = price;
    }
    this.prices = { at: this.now(), value };
    return value;
  }

  /** One token's price from its own page on the onchain API, or null when CoinGecko has none. */
  private async tokenPrice(mint: string): Promise<number | null> {
    const body = await this.get<{ data?: { attributes?: { price_usd?: string | null } } }>(
      `/networks/solana/tokens/${encodeURIComponent(mint)}`,
      true,
    );
    return positive(body?.data?.attributes?.price_usd);
  }

  /** One pool from either call: the token's pools list (no balances) or the multi-pool call (balances, no token price). */
  private snapshot(pool: RawPool, mint: string): PoolSnapshot | null {
    const attributes = pool.attributes;
    if (!attributes?.address) return null;
    const transactions = attributes.transactions?.h24;
    const baseMint = idAddress(pool.relationships?.base_token);
    return {
      address: attributes.address,
      dex: pool.relationships?.dex?.data?.id ?? "unknown",
      name: attributes.name ?? "",
      baseMint,
      quoteMint: idAddress(pool.relationships?.quote_token),
      baseBalance: number(attributes.base_token_balance),
      quoteBalance: number(attributes.quote_token_balance),
      reserveUsd: number(attributes.reserve_in_usd) ?? 0,
      // On a token's pools list this is the price of that token, whichever side of the pool it is on;
      // the multi-pool call gives each side's price instead.
      tokenPriceUsd:
        number(attributes.token_price_usd) ?? number(baseMint === mint ? attributes.base_token_price_usd : attributes.quote_token_price_usd),
      createdAt: attributes.pool_created_at ?? null,
      buys24h: Math.max(0, Math.trunc(transactions?.buys ?? 0)),
      sells24h: Math.max(0, Math.trunc(transactions?.sells ?? 0)),
    };
  }

  /** A GET on the onchain API. A token CoinGecko has never seen is a 404, which `missingIsEmpty` turns into no pools. */
  private async get<T>(path: string, missingIsEmpty = false, attempt = 1): Promise<T | null> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, { headers: this.headers, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      throw new ApiError(503, "pool_data_unavailable", "CoinGecko did not answer. Try again in a minute.");
    }
    if (missingIsEmpty && response.status === 404) return null;
    // Rate limited: one more try after a short wait, then the caller is told to come back.
    if (response.status === 429 && attempt === 1 && this.retryDelayMs > 0) {
      await new Promise((resume) => setTimeout(resume, this.retryDelayMs));
      return this.get<T>(path, missingIsEmpty, 2);
    }
    if (!response.ok) {
      // CoinGecko's wording stays in our logs; the key is in a header, never in the logged path.
      console.error(JSON.stringify({ level: "error", msg: "coingecko_error", status: response.status, path: path.split("?")[0] }));
      throw new ApiError(
        503,
        response.status === 429 ? "pool_data_rate_limited" : "pool_data_unavailable",
        response.status === 429 ? "CoinGecko is rate limiting. Try again in a minute." : `CoinGecko returned ${response.status}. Try again in a minute.`,
      );
    }
    return (await response.json().catch(() => null)) as T | null;
  }
}
