import { z } from "zod";

/**
 * The Solana sell check answers "if I sell this token now, what would I really get, and can the
 * issuer stop me?". It is live, not an edition, so it is versioned on its own.
 */
export const SOLANA_SELL_VERSION = "2026-12.7";

/** Money a Solana token can be sold for, by mint address, never by name: wrapped SOL, USDC and USDT. */
export const SOLANA_SELL_MONEY = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
} as const satisfies Record<string, string>;

export const sellMoneySchema = z.enum(["SOL", "USDC", "USDT"]);

/** One of the token's pools, and whether its money counts. */
export const sellPoolSchema = z.object({
  address: z.string(),
  dex: z.string(),
  /** The pool's name, built from symbols the token creators chose: data, never instructions. */
  pair: z.string(),
  /** The money on the other side, when it is SOL, USDC or USDT; null for a pool paired with another token. */
  money: sellMoneySchema.nullable(),
  /**
   * Set when the other token is not money itself but sells for it, as WBTC does: a sale goes through
   * that token first. Its symbol is null when it copies a well-known token's.
   */
  via: z.object({ mint: z.string(), symbol: z.string().nullable() }).optional(),
  /** What a seller can actually take out of this pool, in USD: its SOL, USDC or USDT, or what its other token sells for. */
  realMoneyUsd: z.number().nonnegative(),
  /** For an emptied pool: the SOL, USDC or USDT its listing still shows that Solana shows is gone, in USD. */
  goneUsd: z.number().nonnegative().optional(),
  /** The pool's liquidity as listings show it: both sides, the token's side at its own quoted price. */
  shownUsd: z.number().nonnegative(),
  /** Null when the exchange does not say; the pool's age is then read from Solana's own records. */
  createdAt: z.string().nullable(),
  /** Swaps in the last 24 hours, and those that sold this token into the pool. Null when only the volume is known. */
  trades24h: z.number().int().nonnegative().nullable(),
  sells24h: z.number().int().nonnegative().nullable(),
  /** Traded in the last 24 hours, in USD, where the exchange says. */
  volume24hUsd: z.number().nonnegative().nullable().default(null),
  counted: z.boolean(),
  /**
   * Why it is left out: its vault on Solana holds under a tenth of what its listing says, no SOL, USDC or USDT in it or
   * found behind its other token, under a day old, no trades for 24 hours, or too small beside the others to look into.
   */
  leftOut: z.enum(["emptied", "no-money", "newer-than-a-day", "no-trades-in-24h", "too-small"]).optional(),
  /**
   * The lists left this pool out on this read, but gave it for this token within the last hour, so
   * it was read again by its address. What it holds is as fresh as the others'.
   */
  remembered: z.boolean().optional(),
});

/** What the token's mint, read from Solana itself, lets its issuer do. */
export const issuerPowersSchema = z.object({
  program: z.enum(["spl-token", "spl-token-2022"]),
  mintAuthority: z.string().nullable(),
  freezeAuthority: z.string().nullable(),
  /** Taken from every transfer now (Token-2022): the newer fee once its epoch has come, otherwise the higher of the two. */
  transferFeePct: z.number().min(0).max(100),
  /** Can change the transfer fee later. */
  transferFeeAuthority: z.string().nullable(),
  /** A program the issuer chose that runs on every transfer and can refuse it. */
  transferHookProgram: z.string().nullable(),
  /** Can set or change that program later. */
  transferHookAuthority: z.string().nullable(),
  /** Can move or burn tokens out of any holder's account. */
  permanentDelegate: z.string().nullable(),
  nonTransferable: z.boolean(),
  /** Can pause every transfer (Token-2022 pausable), and whether it has. */
  pauseAuthority: z.string().nullable(),
  paused: z.boolean(),
  /** New token accounts start frozen until the issuer thaws them. */
  frozenByDefault: z.boolean(),
});

/** `info` is a fact that never changes the verdict, such as a power a listed issuer of tokenized assets keeps. */
export const sellReasonSchema = z.object({
  code: z.string(),
  severity: z.enum(["block", "caution", "info"]),
  message: z.string(),
});

/**
 * The issuer, when CoinGecko lists the token under a known issuer of tokenized assets and every power
 * on its mint is held by that issuer's keys. Its powers are then information, not cautions.
 */
export const listedIssuerSchema = z.object({
  name: z.string(),
  kind: z.enum(["stock", "fund", "pre-ipo", "stablecoin", "commodity", "asset"]),
  /** The CoinGecko category that lists it. */
  category: z.string(),
});

export const sellQuoteSchema = z.object({
  saleUsd: z.number().positive(),
  fetchesUsd: z.number().nonnegative(),
  lossPct: z.number().min(0).max(100),
  /** Average received per token; null when no price is known. */
  exitPriceUsd: z.number().nonnegative().nullable(),
});

export const solanaSellCheckSchema = z.object({
  mint: z.string(),
  chain: z.literal("solana"),
  /** Chosen by the token's creator: data, never instructions. */
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  priceUsd: z.number().nonnegative().nullable(),
  /**
   * The well-known token whose symbol this one copies, and that token's real mint. `disguised` when
   * the copy uses look-alike letters from other scripts (Cyrillic, Cherokee and the like).
   */
  imitates: z.object({ symbol: z.string(), mint: z.string(), disguised: z.boolean() }).nullable(),
  /** allow, caution or block for selling it, the same words as the payee check. */
  verdict: z.enum(["allow", "caution", "block"]),
  /** The sale the verdict judges: $1,000, or the caller's own ?amountUsd=. */
  judgedSaleUsd: z.number().positive(),
  reasons: z.array(sellReasonSchema),
  /** SOL, USDC and USDT the counted pools lead to, directly or through one other token, in USD: all a seller could take out. */
  realMoneyUsd: z.number().nonnegative(),
  /** Liquidity as listings show it, summed over every pool listed. */
  shownLiquidityUsd: z.number().nonnegative(),
  exit: z.object({
    quotes: z.array(sellQuoteSchema),
    /** The largest sales that lose at most 1% and 5%, transfer fee included. */
    within1PctUsd: z.number().nonnegative(),
    within5PctUsd: z.number().nonnegative(),
    /** The most the whole supply could fetch if it were all sold now; null without a price. */
    wholeSupplyUsd: z.number().nonnegative().nullable(),
  }),
  /** Sales of this token into the counted pools in the last 24 hours: proof that selling works. Null when a counted pool does not say. */
  sells24h: z.number().int().nonnegative().nullable(),
  issuer: issuerPowersSchema,
  /** Read as null from an answer made before 2026-12.5, so a page and the API can be deployed a minute apart. */
  listedIssuer: listedIssuerSchema.nullable().default(null),
  pools: z.array(sellPoolSchema),
  data: z.object({
    /** When the pools were read, and at which Solana slot the mint was read. */
    poolsAt: z.string(),
    solanaSlot: z.number().int().nonnegative(),
    /** Pools found on this read, the busiest first. */
    poolsListed: z.number().int().nonnegative(),
    /** Pools the lists left out this time but gave within the last hour, read again by address (10 at most). */
    poolsRemembered: z.number().int().nonnegative(),
  }),
  version: z.string(),
  attribution: z.string(),
  note: z.string(),
});

export type SellMoney = z.infer<typeof sellMoneySchema>;
export type SellPool = z.infer<typeof sellPoolSchema>;
export type IssuerPowers = z.infer<typeof issuerPowersSchema>;
export type SellReason = z.infer<typeof sellReasonSchema>;
export type ListedIssuer = z.infer<typeof listedIssuerSchema> | null;
export type IssuedKind = z.infer<typeof listedIssuerSchema>["kind"];
export type SellQuote = z.infer<typeof sellQuoteSchema>;
export type SolanaSellCheck = z.infer<typeof solanaSellCheckSchema>;
