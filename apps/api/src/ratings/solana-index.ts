/**
 * The Svalin Index for Solana: how much real money (SOL, USDC and USDT) sits in each token's pools, as
 * read from the pools' own accounts, graded by the same bands and the same 24-hour hold as the NEAR
 * Index. Pure; the reads are in solana-pools.ts.
 */
import { BACKING_HOLD_MS, SOLANA_SELL_MONEY, tokenGradeFor, type SellMoney, type TokenGrade } from "@svalin-agent/shared";

import { onChainLabel } from "../lib/text.js";
import { imitatedToken } from "../sell/imitation.js";
import { partName, type MapPart, type MappedPool } from "../sell/pool-map.js";
import { heldDepth, type BackingHistory } from "./near-tokens.js";
import type { MoneyPool, PoolBalance } from "./solana-pools.js";

export const SOLANA_TOKEN_METHODOLOGY = "solana-token-backing-v1";

export const MONEY_DECIMALS: Record<SellMoney, number> = { SOL: 9, USDC: 6, USDT: 6 };
const MONEY = SOLANA_SELL_MONEY as Record<string, SellMoney>;

/** A token joins the map with this much money over all its pools, and stays until it falls under the second. The gap keeps one near the line from going in and out. */
export const MAP_JOIN_USD = 2_000;
export const MAP_LEAVE_USD = 1_000;
/** A pool with less than this is not worth a place on the map. */
export const MAP_POOL_USD = 100;
/** Pools kept per token, the most money first: with the two pump.fun may have opened, as many as one sell check reads. */
export const MAP_POOLS = 28;

/**
 * A pool as remembered from build to build. Times are Unix seconds, 0 for unknown. Its money moved some
 * time after `movedSince`, and every build from `sameSince` on has read the same balance.
 */
export type KnownPool = MoneyPool & { since: number; movedSince: number; sameSince: number; moneyRaw: number };

/** Dollars in the money side of a pool. */
export function moneyUsd(money: string, raw: number, prices: Record<SellMoney, number>): number {
  const kind = MONEY[money];
  return kind ? (raw / 10 ** MONEY_DECIMALS[kind]) * prices[kind] : 0;
}

/** Real money by token, over all these pools. */
export function backingOf(pools: readonly { token: string; money: string; moneyRaw: number }[], prices: Record<SellMoney, number>): Map<string, number> {
  const backing = new Map<string, number>();
  for (const pool of pools) backing.set(pool.token, (backing.get(pool.token) ?? 0) + moneyUsd(pool.money, pool.moneyRaw, prices));
  return backing;
}

/** The tokens to keep: enough money to join, or already on the map and not yet fallen under the lower line. */
export function tokensToKeep(backing: ReadonlyMap<string, number>, known: ReadonlySet<string>): Set<string> {
  return new Set([...backing].filter(([token, usd]) => usd >= (known.has(token) ? MAP_LEAVE_USD : MAP_JOIN_USD)).map(([token]) => token));
}

/**
 * This build's pools with what earlier builds knew: when each was first seen, since when its money is
 * known to have moved, and since when it has stood still. A pool whose balance changed between two builds was used after the first of them.
 * `created` is a start date its exchange gives, trusted only when it is not in the future.
 */
export function rememberPools(previous: { at: number; pools: readonly KnownPool[] } | null, now: PoolBalance[], at: number, created: ReadonlyMap<string, number> = new Map()): KnownPool[] {
  const before = new Map(previous?.pools.map((pool) => [pool.address, pool]));
  return now.map(({ tokenRaw: _, ...pool }) => {
    const known = before.get(pool.address);
    const start = created.get(pool.address);
    const seen = Math.min(known?.since || at, start && start > 0 ? start : at);
    const same = known?.moneyRaw === pool.moneyRaw;
    return { ...pool, since: seen, movedSince: known && !same ? previous!.at : (known?.movedSince ?? 0), sameSince: same ? known.sameSince : at };
  });
}

/** The pools whose money has not moved for a day: it is there, but nobody buys or sells. */
export const idlePools = (pools: readonly KnownPool[], at: number): KnownPool[] => pools.filter((pool) => pool.sameSince <= at - BACKING_HOLD_MS / 1000);

/** What the Index shows of a token beside its grade. */
export type TokenFacts = { symbol: string | null; priceUsd: number | null };
/** Mint, symbol, price in USD, real money the grade is based on, grade. The same places as in the NEAR Index. */
export type SolanaRow = [mint: string, symbol: string, priceUsd: number | null, backingUsd: number, grade: TokenGrade];
export type SolanaNote = {
  /** This token's symbol copies a well-known one's. */
  imitates?: string;
  /** Its pools hold this much now, but not for 24 hours yet, so the grade does not count it. */
  notYetHeldUsd?: number;
  /** This much of its money sits in pools nobody used for 24 hours, and without it the grade would be lower. */
  idleUsd?: number;
};
export type SolanaTokenIndex = {
  generatedAt: string;
  methodology: string;
  prices: Record<SellMoney, number>;
  counts: Record<TokenGrade, number>;
  rows: SolanaRow[];
  notes: Record<string, SolanaNote>;
};

/**
 * Grades every token whose pools hold enough for a D now or have held it for the last 24 hours. The rest
 * of Solana, millions of tokens, is not listed: a missing token has too little money to be graded.
 */
export function rateSolanaTokens(backing: ReadonlyMap<string, number>, idle: ReadonlyMap<string, number>, history: BackingHistory, facts: ReadonlyMap<string, TokenFacts>, prices: Record<SellMoney, number>, now: Date): SolanaTokenIndex {
  const held = heldDepth(history, now.getTime(), true);
  const rows: SolanaRow[] = [];
  const notes: Record<string, SolanaNote> = {};
  for (const [mint, usd] of backing) {
    const backingUsd = Math.round(held.get(mint) ?? 0);
    const today = Math.round(usd);
    if (tokenGradeFor(backingUsd) === "F" && tokenGradeFor(today) === "F") continue;
    const { symbol, priceUsd } = facts.get(mint) ?? { symbol: null, priceUsd: null };
    const note: SolanaNote = {};
    const copied = imitatedToken(mint, symbol);
    if (copied) note.imitates = copied.symbol;
    if (tokenGradeFor(today) !== tokenGradeFor(backingUsd) && today > backingUsd) note.notYetHeldUsd = today;
    const unused = idle.get(mint) ?? 0;
    if (tokenGradeFor(Math.min(backingUsd, usd - unused)) !== tokenGradeFor(backingUsd)) note.idleUsd = Math.round(unused);
    if (Object.keys(note).length > 0) notes[mint] = note;
    rows.push([mint, onChainLabel(symbol ?? undefined, 24) ?? `${mint.slice(0, 10)}…`, priceUsd === null ? null : Number(priceUsd.toPrecision(6)), backingUsd, tokenGradeFor(backingUsd)]);
  }
  rows.sort((left, right) => right[3] - left[3] || (left[0] < right[0] ? -1 : 1));
  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  for (const row of rows) counts[row[4]] += 1;
  return { generatedAt: now.toISOString(), methodology: SOLANA_TOKEN_METHODOLOGY, prices, counts, rows, notes };
}

/** The map in 256 parts by the first byte of the token's address, so a check reads a few kilobytes. Every part is written, so a missing file always means trouble, never "no tokens here". */
export function mapParts(pools: readonly KnownPool[], prices: Record<SellMoney, number>, at: number, read: Record<string, number>): Map<string, MapPart> {
  const parts = new Map<string, MapPart>(Array.from({ length: 256 }, (_, byte) => [byte.toString(16).padStart(2, "0"), { at, read, tokens: {} }]));
  const byToken = new Map<string, KnownPool[]>();
  for (const pool of pools) byToken.set(pool.token, [...(byToken.get(pool.token) ?? []), pool]);
  for (const [token, own] of byToken) {
    const kept = own
      .map((pool) => ({ pool, usd: moneyUsd(pool.money, pool.moneyRaw, prices) }))
      .filter(({ usd }) => usd >= MAP_POOL_USD)
      .sort((a, b) => b.usd - a.usd)
      .slice(0, MAP_POOLS)
      .map(({ pool }): MappedPool => [pool.address, pool.since, pool.movedSince, pool.moneyRaw]);
    if (kept.length > 0) parts.get(partName(token))!.tokens[token] = kept;
  }
  return parts;
}
