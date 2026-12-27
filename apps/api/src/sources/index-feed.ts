import type { RatedTokenRow, TokenNote } from "@svalin-agent/shared";

import { ApiError } from "../lib/errors.js";
import { callFetch, fetchPublished } from "../lib/fetch.js";

type FetchLike = typeof fetch;

/** The latest edition, parsed once for single-token lookups. */
export type ParsedIndex = {
  generatedAt: string;
  methodology: string;
  byContract: Map<string, RatedTokenRow>;
  notes: Map<string, TokenNote>;
};

/** One token in the latest edition: its row and note, if any, and which edition it is. */
export type IndexedToken = {
  row: RatedTokenRow | undefined;
  note: TokenNote | undefined;
  edition: { generatedAt: string; methodology: string };
};

/** Something that returns the latest published index edition as JSON text. */
export interface IndexFeed {
  latest(): Promise<string>;
  /** The latest edition parsed, reused while the edition is unchanged. Rejects when it cannot be fetched. */
  parsed?(): Promise<ParsedIndex>;
}

export function parseIndex(text: string): ParsedIndex {
  const body = JSON.parse(text) as { generatedAt?: string; methodology?: string; rows?: RatedTokenRow[]; notes?: Record<string, TokenNote> };
  return {
    generatedAt: body.generatedAt ?? "",
    methodology: body.methodology ?? "",
    byContract: new Map((body.rows ?? []).map((row) => [row[0], row])),
    notes: new Map(Object.entries(body.notes ?? {})),
  };
}

/**
 * One token's row in the latest edition (undefined if it is not graded there), with the edition.
 * Rejects when the edition cannot be fetched, so callers can tell "not graded" from "unavailable".
 */
export async function indexedToken(feed: IndexFeed, contract: string): Promise<IndexedToken & { index: ParsedIndex }> {
  const index = feed.parsed ? await feed.parsed() : parseIndex(await feed.latest());
  return {
    index,
    row: index.byContract.get(contract),
    note: index.notes.get(contract),
    edition: { generatedAt: index.generatedAt, methodology: index.methodology },
  };
}

/** How long the last edition read is still served while the file host refuses; it carries its own `generatedAt`. */
export const KEEP_EDITION_MS = 12 * 60 * 60_000;
/** While it refuses, how often a request asks it again. */
const ASK_AGAIN_MS = 60_000;

/**
 * The Svalin Index is built on a schedule (scripts/near-index.ts) and published as a static file.
 * The API serves the latest edition as-is: it is too large to rebuild inside a request, and serving
 * the published file means every edition anyone sees is one that was recorded.
 */
export class RemoteIndexFeed implements IndexFeed {
  // Only finished readings are kept: on Cloudflare Workers one request must not wait on another's I/O.
  private kept: { body: string; readAt: number; askAt: number } | undefined;
  private parsedKept: { body: string; parsed: ParsedIndex } | undefined;

  constructor(
    private readonly url: string,
    private readonly fetchImpl: FetchLike = callFetch,
    private readonly ttlMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
    private readonly retryWaitsMs?: readonly number[],
  ) {}

  async latest(): Promise<string> {
    const kept = this.kept;
    const usable = kept !== undefined && this.now() - kept.readAt < KEEP_EDITION_MS;
    if (kept && usable && this.now() < kept.askAt) return kept.body;
    // Whoever asks does it for everyone: until the answer is in, the others are served the edition in hand.
    if (kept) kept.askAt = this.now() + ASK_AGAIN_MS;
    try {
      // With an edition in hand there is no reason to keep the caller waiting for another try.
      const response = await fetchPublished(this.url, 10_000, this.fetchImpl, usable ? [] : this.retryWaitsMs);
      if (!response.ok) throw new Error(`index feed returned ${response.status}`);
      const body = await response.text();
      // An error page or half a file can come with a 200, and must not take the good edition's place.
      if (!body.startsWith("{") || !body.trimEnd().endsWith("}")) throw new Error("index feed is not a whole JSON file");
      this.kept = { body, readAt: this.now(), askAt: this.now() + this.ttlMs };
      return body;
    } catch (error) {
      console.error(JSON.stringify({ level: "error", msg: "index_feed_failed", url: this.url, servingKept: usable, error: String(error).slice(0, 200) }));
      if (!usable) throw new ApiError(503, "index_unavailable", "The token index is not available right now.", "Retry in a few minutes.");
      return kept.body;
    }
  }

  /** Parsed once per edition, so lookups do not re-read the whole file. */
  async parsed(): Promise<ParsedIndex> {
    const body = await this.latest();
    if (this.parsedKept?.body !== body) this.parsedKept = { body, parsed: parseIndex(body) };
    return this.parsedKept.parsed;
  }
}
