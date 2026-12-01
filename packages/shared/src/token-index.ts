import { z } from "zod";

/**
 * Token grades answer one question: how much of a $1,000 sale would be lost to price movement,
 * given the trusted money in the token's pools? Shared by the API, which computes them, and the
 * website, which explains them.
 */
export const tokenGradeSchema = z.enum(["A", "B", "C", "D", "F"]);

export const TOKEN_SALE_USD = 1_000;

/** Minimum pool backing per grade; loss on a $1,000 sale is about sale / (backing + sale). */
export const TOKEN_GRADE_FLOORS: readonly { grade: Exclude<TokenGrade, "F">; backingUsd: number }[] = [
  { grade: "A", backingUsd: 1_000_000 }, // loses under 0.1%
  { grade: "B", backingUsd: 100_000 }, // under 1%
  { grade: "C", backingUsd: 20_000 }, // under 5%
  { grade: "D", backingUsd: 3_000 }, // under 25%
];

export function tokenGradeFor(backingUsd: number): TokenGrade {
  return TOKEN_GRADE_FLOORS.find((floor) => backingUsd >= floor.backingUsd)?.grade ?? "F";
}

/**
 * Share of a sale lost to price movement, from 0 to 1: about sale / (backing + sale) in a
 * constant-product pool. Grades use a $1,000 sale; a guard checking a real trade passes its size.
 */
export function saleLoss(backingUsd: number, saleUsd: number = TOKEN_SALE_USD): number {
  return backingUsd > 0 ? saleUsd / (backingUsd + saleUsd) : 1;
}

/**
 * What a sale of `saleUsd` at the quoted price would actually fetch: sale x backing / (backing + sale).
 * Always less than the backing itself, however large the sale.
 */
export function saleProceeds(backingUsd: number, saleUsd: number): number {
  return saleUsd > 0 ? saleUsd * (1 - saleLoss(backingUsd, saleUsd)) : 0;
}

/** The largest sale that loses at most `maxLoss` (0 to 1): backing x maxLoss / (1 - maxLoss). */
export function largestSale(backingUsd: number, maxLoss: number): number {
  return backingUsd > 0 && maxLoss > 0 && maxLoss < 1 ? (backingUsd * maxLoss) / (1 - maxLoss) : 0;
}

/** Sale sizes every token's exit prices are quoted at. */
export const EXIT_SALE_SIZES_USD: readonly number[] = [1_000, 10_000, 100_000];

/** Backing must hold this long before it can raise a grade, so a fresh pool cannot buy one. */
export const BACKING_HOLD_MS = 24 * 60 * 60 * 1000;

/** Top-10 holder share at or above which a token is flagged as concentrated. */
export const CONCENTRATION_FLAG_PCT = 80;

/**
 * One rated token: contract, symbol, quoted price, pool backing (USD), grade, then the
 * enrichment that only tokens with real backing get (null otherwise): market cap at the quoted
 * price (price x total supply), share held by the top 10 holders outside pools, bridges and
 * NEAR Intents, and holder count.
 */
export const ratedTokenSchema = z.tuple([
  z.string(),
  z.string(),
  z.number().positive(),
  z.number().nonnegative(),
  tokenGradeSchema,
  z.number().nonnegative().nullable(),
  z.number().min(0).max(100).nullable(),
  z.number().int().nonnegative().nullable(),
]);

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * The NEAR block an edition read its pools at, from near-token-backing-v2: anyone can read exactly
 * the same pools again from an archive node.
 */
export const nearBlockSchema = z.object({ height: z.number().int().positive(), hash: z.string().min(1) });

/**
 * What an edition was computed from, so anyone can recompute its grades: the exact Rhea Finance
 * responses (archived beside the edition, identified by SHA-256) and the Svalin code commit.
 */
export const indexProvenanceSchema = z.object({
  code: z.object({ repository: z.url(), commit: z.string() }),
  inputs: z.object({ pricesSha256: sha256Schema, poolsSha256: sha256Schema }),
  /** From near-token-backing-v2: the block the pools were read at. */
  block: nearBlockSchema.optional(),
  /**
   * Where the prices came from. Absent means Rhea Finance's price list. `intear-near` means Intear's
   * price list and NEAR's own pools, used while Rhea's list cannot be read; the tokens stay those of
   * Rhea's last list.
   */
  priceSource: z.enum(["rhea", "intear-near"]).optional(),
});

/**
 * Why a grade changed since the previous sealed edition, from near-token-backing-v2:
 * - `price`: the prices of the tokens backing it moved (mostly NEAR's), with the same money in its pools;
 * - `money-out` and `money-in`: money left or came into its pools, at the same prices;
 * - `price-and-money`: both moved, and either one alone would explain it, or neither would alone;
 * - `method`: the previous edition was graded by another methodology.
 */
export const gradeChangeReasonSchema = z.enum(["price", "money-out", "money-in", "price-and-money", "method"]);

/**
 * Every grade that changed since the previous sealed edition, each with one reason. Worked out from
 * the two editions' archived files alone, so anyone can recompute it.
 */
export const gradeChangesSchema = z.object({
  /** The sealed edition compared with (editions-v2/<day>, or editions/<day> on the trial's first day), its time and fingerprint. */
  since: daySchema,
  sinceGeneratedAt: z.iso.datetime(),
  sinceFingerprint: sha256Schema,
  sinceMethodology: z.string(),
  /**
   * By contract: the grade then, the grade now, and why. Tokens new to the Index or gone from it are
   * not listed. `estimated` marks a reason worked out from today's pools at both editions' prices,
   * because the backing detail does not reach back to the backing the earlier grade used (the trial's
   * first days); every other reason is exact.
   */
  tokens: z.record(
    z.string(),
    z.object({ from: tokenGradeSchema, to: tokenGradeSchema, reason: gradeChangeReasonSchema, estimated: z.literal(true).optional() }),
  ),
});

/**
 * What a row cannot say about a token, kept beside the rows for the few tokens it applies to.
 * Like market data, notes come from outside Rhea Finance's price list and are not part of the grade.
 */
export const tokenNoteSchema = z.object({
  /** The token's on-chain name, given when it warns about the token itself. */
  name: z.string().optional(),
  /** The token's own name or symbol says it is a test, or not to be bought. */
  selfDeclaredTest: z.literal(true).optional(),
  /** The holder count is a lower bound, from FastNEAR's list of the largest holders where NearBlocks has no count, or capped by NearBlocks. */
  holdersAtLeast: z.literal(true).optional(),
  /** Curated, from late November 2026: the project behind the token, such as Rhea Finance. */
  project: z.string().optional(),
  /** Curated: the token was retired and converted into this one, as REF was into RHEA. */
  replacedBy: z.string().optional(),
  /** Curated: the token cannot be transferred, so it cannot be sold in a pool (xRHEA, staked RHEA). */
  nonTransferable: z.literal(true).optional(),
});

/** The published index file. Rows instead of objects keep it small enough for a browser. */
export const nearTokenIndexSchema = z.object({
  generatedAt: z.iso.datetime(),
  methodology: z.string(),
  counts: z.object({ A: z.number().int(), B: z.number().int(), C: z.number().int(), D: z.number().int(), F: z.number().int() }),
  provenance: indexProvenanceSchema.optional(),
  rows: z.array(ratedTokenSchema),
  /** Per-token notes by contract, from 4 November 2026. */
  notes: z.record(z.string(), tokenNoteSchema).optional(),
  /** From near-token-backing-v2: the grades that changed since the previous sealed edition, and why. */
  changes: gradeChangesSchema.optional(),
});

/**
 * The record that seals an edition: hashes of its archived inputs and of the index file. Its
 * `fingerprint` (SHA-256 of the other fields, in this order) is what gets written on chain.
 */
const editionFileSchema = z.object({ path: z.string(), sha256: sha256Schema });

export const indexEditionSchema = z.object({
  generatedAt: z.iso.datetime(),
  methodology: z.string(),
  code: indexProvenanceSchema.shape.code,
  files: z.object({
    prices: editionFileSchema,
    pools: editionFileSchema,
    index: editionFileSchema,
    /** Rhea Finance's concentrated-liquidity (DCL) pools, from near-token-backing-v1. */
    dclPools: editionFileSchema.optional(),
    /** The backing history the 24-hour hold was applied from, from near-token-backing-v1. */
    history: editionFileSchema.optional(),
    /** From near-token-backing-v2: the trusted tokens behind every history point, and each run's prices for them. */
    backingDetail: editionFileSchema.optional(),
  }),
  /** From near-token-backing-v2: the NEAR block the classic and DCL pools were read at. */
  block: nearBlockSchema.optional(),
  fingerprint: sha256Schema,
});

/**
 * What NEAR Intents (1Click) would pay for a $1,000 sale of each token it lists, from
 * near-token-backing-v2. Shown beside the grade, never inside it: quotes cannot be re-checked later,
 * and Intents lists only a few dozen NEAR tokens. `grade` is the Svalin grade at the time;
 * `impliedGrade` is the band the quoted loss falls in. A real swap also pays pool and route fees
 * that grades leave out, so one band apart is expected: `disagrees` marks two bands or more, or no
 * route for a token graded C or better.
 */
export const intentsQuoteSchema = z.object({
  grade: tokenGradeSchema,
  fetchesUsd: z.number().nonnegative().nullable(),
  lossPct: z.number().min(0).max(100).nullable(),
  impliedGrade: tokenGradeSchema.nullable(),
  disagrees: z.boolean(),
  /** Why there is no quote: Intents found no route, or the request failed. */
  error: z.string().optional(),
});

export const intentsQuotesSchema = z.object({
  generatedAt: z.iso.datetime(),
  /** The Index edition the grades are from. */
  indexGeneratedAt: z.iso.datetime(),
  source: z.string(),
  saleUsd: z.number().positive(),
  destination: z.string(),
  quotes: z.record(z.string(), intentsQuoteSchema),
});

/**
 * One run's two methodologies side by side, during a trial: how many tokens each grades, the grade
 * counts, and every token whose grade differs.
 */
export const methodologyTrialSchema = z.object({
  generatedAt: z.iso.datetime(),
  current: z.object({ methodology: z.string(), generatedAt: z.iso.datetime(), tokens: z.number().int(), counts: nearTokenIndexSchema.shape.counts }),
  trial: z.object({ methodology: z.string(), generatedAt: z.iso.datetime(), tokens: z.number().int(), counts: nearTokenIndexSchema.shape.counts }),
  /** Tokens graded by both whose grades differ, by contract: [symbol, current grade, current backing, trial grade, trial backing]. */
  differ: z.record(z.string(), z.tuple([z.string(), tokenGradeSchema, z.number().nonnegative(), tokenGradeSchema, z.number().nonnegative()])),
  /** Tokens only one of them grades. */
  onlyCurrent: z.number().int().nonnegative(),
  onlyTrial: z.number().int().nonnegative(),
});

/** Where a token stands at the end of a window: a grade, or gone from the Index altogether. */
const migrationTargetSchema = z.enum(["A", "B", "C", "D", "F", "gone"]);

/**
 * How grades moved between a sealed edition and a later one, the way rating agencies publish
 * transition matrices: `matrix[grade then][grade now]` counts tokens.
 */
export const gradeMigrationSchema = z.object({
  days: z.number().int().positive(),
  /** The sealed edition the window starts from (editions/<day> in the svalin-index repository). */
  sealedDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  from: z.iso.datetime(),
  tokens: z.number().int().nonnegative(),
  // Partial: Zod 4's z.record would require every grade and target to be present.
  matrix: z.partialRecord(tokenGradeSchema, z.partialRecord(migrationTargetSchema, z.number().int().nonnegative())),
  upgraded: z.number().int().nonnegative(),
  downgraded: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  gone: z.number().int().nonnegative(),
  /** Tokens that had real backing at the start and have none now. */
  lostAllBacking: z.number().int().nonnegative(),
});

/** Published beside each edition. Windows appear once there are sealed editions old enough. */
export const trackRecordSchema = z.object({
  generatedAt: z.iso.datetime(),
  methodology: z.string(),
  windows: z.array(gradeMigrationSchema),
});

/** How many days of points the daily file keeps. */
export const TOKEN_DAILY_DAYS = 30;

/** One token's points, one per day of `days`: [quoted prices, real backing], null where it was not in the Index. */
export const tokenDailySeriesSchema = z.tuple([z.array(z.number().positive().nullable()), z.array(z.number().nonnegative().nullable())]);

/**
 * One point a day for each token over the last 30 days, for the small charts on the ratings page:
 * the quoted price and the real backing its grade used, taken from the day's latest edition.
 * Built from the editions themselves and published beside them; it never changes a grade.
 */
export const tokenDailySchema = z.object({
  generatedAt: z.iso.datetime(),
  /** The days the points are for, as YYYY-MM-DD in UTC, oldest first. */
  days: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  tokens: z.record(z.string(), tokenDailySeriesSchema),
});

/** One sale size: what it fetches, the share lost, and the average price per token received. */
export const exitQuoteSchema = z.object({
  saleUsd: z.number().positive(),
  fetchesUsd: z.number().nonnegative(),
  lossPct: z.number().min(0).max(100),
  exitPriceUsd: z.number().nonnegative(),
});

/**
 * One token's grade and exit prices: what selling it would actually fetch from the real money in
 * its pools, derived from an Index edition's backing so anyone can recompute it.
 */
export const tokenExitSchema = z.object({
  contract: z.string(),
  symbol: z.string(),
  grade: tokenGradeSchema,
  priceUsd: z.number().positive(),
  backingUsd: z.number().nonnegative(),
  marketCapUsd: z.number().nonnegative().nullable(),
  top10Pct: z.number().min(0).max(100).nullable(),
  holders: z.number().int().nonnegative().nullable(),
  /** `holders` is a lower bound. */
  holdersAtLeast: z.literal(true).optional(),
  /** The token's own name says it is a test, or not to be bought; `name` is that on-chain name. */
  selfDeclaredTest: z.literal(true).optional(),
  name: z.string().optional(),
  /** The token was retired and converted into this one (REF into RHEA). */
  replacedBy: z.string().optional(),
  /** The token cannot be transferred, so none of these sales can happen. */
  nonTransferable: z.literal(true).optional(),
  exit: z.object({
    quotes: z.array(exitQuoteSchema),
    /** The largest sales that lose at most 1% and 5%: how much can leave near the quoted price. */
    within1PctUsd: z.number().nonnegative(),
    within5PctUsd: z.number().nonnegative(),
    /** The most the whole supply could fetch if it were all sold now; null when supply is unknown. */
    wholeSupplyUsd: z.number().nonnegative().nullable(),
  }),
  edition: z.object({ generatedAt: z.string(), methodology: z.string() }),
  note: z.string(),
});

/**
 * A token's grade in an edition published on NEAR, with its Merkle proof. `grade` is exactly what a
 * Svalin Guard vault's `request_buy` takes, and with `token` what the registry's `verify` takes.
 */
export const tokenProofSchema = z.object({
  token: z.string(),
  grade: z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    grade: tokenGradeSchema,
    backing_usd: z.number().int().nonnegative(),
    proof: z.array(z.object({ hash: sha256Schema, left: z.boolean() })),
  }),
  /** The leaf the proof is for: svalin-index/1|day|token|grade|backing_usd. */
  leaf: z.string(),
  /** The edition's root as the registry records it. */
  root: sha256Schema,
  /** The Svalin Ratings registry contract to verify against. */
  registry: z.string(),
  methodology: z.string(),
  note: z.string(),
});

export type TokenGrade = z.infer<typeof tokenGradeSchema>;
export type TokenProof = z.infer<typeof tokenProofSchema>;
export type ExitQuote = z.infer<typeof exitQuoteSchema>;
export type TokenExit = z.infer<typeof tokenExitSchema>;
export type RatedTokenRow = z.infer<typeof ratedTokenSchema>;
export type TokenNote = z.infer<typeof tokenNoteSchema>;
export type GradeMigration = z.infer<typeof gradeMigrationSchema>;
export type TrackRecord = z.infer<typeof trackRecordSchema>;
export type TokenDaily = z.infer<typeof tokenDailySchema>;
export type TokenDailySeries = z.infer<typeof tokenDailySeriesSchema>;
export type NearTokenIndex = z.infer<typeof nearTokenIndexSchema>;
export type IndexProvenance = z.infer<typeof indexProvenanceSchema>;
export type IndexEdition = z.infer<typeof indexEditionSchema>;
export type NearBlock = z.infer<typeof nearBlockSchema>;
export type GradeChangeReason = z.infer<typeof gradeChangeReasonSchema>;
export type GradeChanges = z.infer<typeof gradeChangesSchema>;
export type IntentsQuote = z.infer<typeof intentsQuoteSchema>;
export type IntentsQuotes = z.infer<typeof intentsQuotesSchema>;
export type MethodologyTrial = z.infer<typeof methodologyTrialSchema>;
