/**
 * The Index's scorecard for one month, from the sealed editions in a clone of the svalin-index
 * repository. Prints it; nothing is published.
 *
 *   git clone https://github.com/noobshole/svalin-index
 *   pnpm --filter @svalin-agent/api run index:scorecard ../../svalin-index 2026-12
 *
 * It starts from the last edition sealed before the month, or from the month's first when there is
 * none of the same methodology. Every file it reads that an edition's record hashes is checked
 * against that hash first. NEAR Intents' quotes are not part of that record.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";

import { indexEditionSchema, intentsQuotesSchema, nearTokenIndexSchema } from "@svalin-agent/shared";

import type { BackingDetail } from "../src/ratings/backing-detail.js";
import { sha256Hex } from "../src/ratings/edition.js";
import { scorecard, type ScoredEdition } from "../src/ratings/scorecard.js";

const [repository, month] = process.argv.slice(2);
if (!repository || !/^\d{4}-\d{2}$/.test(month ?? "")) throw new Error("usage: index:scorecard <svalin-index folder> <YYYY-MM>");
const root = resolve(repository, "editions-v2");

function read(day: string): ScoredEdition {
  const file = (path: string) => readFileSync(resolve(root, day, path));
  const record = indexEditionSchema.parse(JSON.parse(file("edition.json").toString("utf8")));
  /** A file its record lists. The record hashes the text, before it was compressed. */
  const checked = (entry: { path: string; sha256: string } | undefined) => {
    if (!entry) throw new Error(`${day}: its record names no backing detail`);
    const text = (entry.path.endsWith(".gz") ? gunzipSync(file(entry.path)) : file(entry.path)).toString("utf8");
    if (sha256Hex(text) !== entry.sha256) throw new Error(`${day}: ${entry.path} is not the file that was sealed`);
    return text;
  };
  const quotes = resolve(root, day, "near-intents-quotes.json");
  return {
    day,
    fingerprint: record.fingerprint,
    index: nearTokenIndexSchema.parse(JSON.parse(checked(record.files.index))),
    detail: JSON.parse(checked(record.files.backingDetail)) as BackingDetail,
    quotes: existsSync(quotes) ? intentsQuotesSchema.parse(JSON.parse(readFileSync(quotes, "utf8"))) : null,
  };
}

const sealed = readdirSync(root).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort();
const days = sealed.filter((day) => day.startsWith(`${month}-`));
const before = sealed.filter((day) => day < `${month}-01`).at(-1);
if (days.length === 0) throw new Error(`no edition was sealed in ${month}`);
const editions = days.map(read);
if (before) {
  const earlier = read(before);
  if (earlier.index.methodology === editions[0]!.index.methodology) editions.unshift(earlier);
}
console.log(JSON.stringify(scorecard(editions), null, 2));
