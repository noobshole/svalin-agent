/**
 * The map of pools: for each token with real money, the pools that hold it, listed ahead of time by the
 * Solana Index build (scripts/solana-index.ts). A sell check that knows where a token's pools are only
 * has to read what they hold, instead of searching every exchange for them.
 *
 * The map is a list of places to look, never a source of money: each pool's account and balances are
 * still read from Solana for every answer. Its word is taken for one thing, that a pool is a day old and
 * was used within a day, so whoever writes it must be trusted that far. An old map can only leave a pool
 * out. Without the map the check searches as it does for any token that is not on it.
 */
import { callFetch } from "../lib/fetch.js";
import { addressBytes } from "./program-address.js";

/** One pool on the map: its address, when it was first seen and when its tokens last moved (Unix seconds, 0 for unknown), and how many of the token it held, in raw units. */
export type MappedPool = [address: string, since: number, movedSince: number, tokenRaw: number];
/** One part of the map: the tokens whose address starts with the same byte. */
export type MapPart = {
  /** When the balances were read, in Unix seconds. */
  at: number;
  /** By exchange program: when every one of its pools was last looked through. */
  read: Record<string, number>;
  tokens: Record<string, MappedPool[]>;
};
/** What the map knows of one token. `pools` is empty for a token that is not on it. */
export type Mapped = { at: number; read: Record<string, number>; pools: { address: string; since: number; movedSince: number; tokenRaw: number }[] };

/** A map older than this no longer speaks for an exchange: a pool made since could be a day old by now. */
export const MAP_SPEAKS_FOR_S = 24 * 60 * 60;
/** How long one part is kept before it is asked for again, and how many. */
const KEEP_MS = 10 * 60_000;
const DOWN_MS = 60_000;
const PARTS_KEPT = 64;
/** A part is at most about 40 kilobytes; one this large is not ours. */
const MOST_BYTES = 1_000_000;

export const partName = (mint: string): string => addressBytes(mint)[0]!.toString(16).padStart(2, "0");

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isPool = (pool: unknown): pool is MappedPool =>
  Array.isArray(pool) && pool.length === 4 && typeof pool[0] === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool[0]) && isTime(pool[1]) && isTime(pool[2]) && isTime(pool[3]);

export class PoolMap {
  private readonly parts = new Map<string, { until: number; part: MapPart | null }>();
  /** After a failure no other part is asked for until this time: a check has few calls to spare. */
  private downUntil = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = callFetch,
    private readonly timeoutMs = 2_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** What the map knows of this token, or null when the map cannot be read. Never throws: a check goes on without it. */
  async of(mint: string): Promise<Mapped | null> {
    const part = await this.part(partName(mint));
    if (!part) return null;
    const known: unknown = Object.hasOwn(part.tokens, mint) ? part.tokens[mint] : [];
    const pools = (Array.isArray(known) ? known : []).filter(isPool).map(([address, since, movedSince, tokenRaw]) => ({ address, since, movedSince, tokenRaw }));
    return { at: part.at, read: part.read, pools };
  }

  private async part(name: string): Promise<MapPart | null> {
    const kept = this.parts.get(name);
    if (kept && this.now() < kept.until) return kept.part;
    if (this.now() < this.downUntil) return kept?.part ?? null;
    const part = await this.fetchPart(name).catch((error: unknown) => {
      console.error(JSON.stringify({ level: "error", msg: "pool_map_failed", part: name, error: String(error).slice(0, 160) }));
      return null;
    });
    // An older copy is still right about where the pools are, so it serves while a new one cannot be read.
    if (!part) {
      this.downUntil = this.now() + DOWN_MS;
      return kept?.part ?? null;
    }
    this.parts.delete(name);
    this.parts.set(name, { until: this.now() + KEEP_MS, part });
    while (this.parts.size > PARTS_KEPT) this.parts.delete(this.parts.keys().next().value!);
    return part;
  }

  private async fetchPart(name: string): Promise<MapPart> {
    const response = await this.fetchImpl(`${this.baseUrl}/${name}.json`, { signal: AbortSignal.timeout(this.timeoutMs) });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const text = await response.text();
    if (text.length > MOST_BYTES) throw new Error("too large");
    const part = JSON.parse(text) as MapPart | null;
    if (!part || !isTime(part.at) || !part.tokens || typeof part.tokens !== "object" || !part.read || typeof part.read !== "object") throw new Error("not a map");
    // A clock that is ahead would keep an old map speaking for an exchange.
    const now = this.now() / 1000;
    if (part.at > now + 600) throw new Error("dated in the future");
    return { at: part.at, read: Object.fromEntries(Object.entries(part.read).filter(([, at]) => isTime(at) && at <= now + 600)), tokens: part.tokens };
  }
}
