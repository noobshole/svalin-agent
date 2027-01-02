import type { GradeChangeReason, GradeMigration, IntentsQuotes, NearTokenIndex, TokenGrade } from "@svalin-agent/shared";

import { valueAt, type BackingDetail } from "./backing-detail.js";
import { gradeMigration } from "./track-record.js";

/**
 * The Index's monthly scorecard: what became of the grades of one sealed edition by a later one,
 * misses included. Pure, so anyone can recompute it from the sealed editions.
 *
 * Money is counted in the trusted tokens the pools hold, all at the first edition's prices, so a
 * token whose price fell has not "lost" anything here: only money that left the pools counts.
 */

/** Below half of its money a token has lost it. Graded C or better, that is a miss. */
const LOST = 0.5;
/** Pools with less than this at the start say nothing when they empty. */
const MIN_MONEY_USD = 100;
const GRADES: readonly TokenGrade[] = ["A", "B", "C", "D", "F"];
const HOUR = 3_600_000;

export type ScoredEdition = {
  /** The day it was sealed, YYYY-MM-DD. */
  day: string;
  fingerprint: string;
  index: NearTokenIndex;
  detail: BackingDetail;
  quotes: IntentsQuotes | null;
};

type Fall = { contract: string; symbol: string; from: TokenGrade; to: TokenGrade | "gone"; moneyThenUsd: number; moneyNowUsd: number };

type Apart = { contract: string; symbol: string; gradeTooHigh: number; gradeTooLow: number; noRoute: number };

export type Scorecard = {
  methodology: string;
  from: { day: string; fingerprint: string };
  to: { day: string; fingerprint: string };
  editions: number;
  /** How many tokens of each grade had $100 or more at the start, and how many of those lost more than half of it. */
  byGrade: Record<TokenGrade, { tokens: number; lostHalf: number; lostNearlyAll: number }>;
  /** How many tokens of each grade have which grade now. */
  grades: GradeMigration["matrix"];
  /** Graded C or better at the start, and more than half of the money gone at the end. */
  misses: Fall[];
  /** Grades that fell, by reason, over every edition after the first. */
  fallsByReason: Partial<Record<GradeChangeReason, number>>;
  /**
   * Money that left a token graded D or better between two sealed editions: more than half of it. `seenWithinHours`
   * is the time between the last run that still saw the money and the first that did not.
   */
  suddenFalls: (Fall & { day: string; seenWithinHours: number })[];
  /**
   * Beside NEAR Intents' quotes for the same $1,000 sale, over every edition: how many tokens were quoted, those never
   * two grades or more apart from it, and for each of the others on how many days which way. No route counts for a
   * token graded C or better.
   */
  secondOpinion: { tokens: number; agreed: number; apart: Apart[] };
};

export function scorecard(editions: readonly ScoredEdition[]): Scorecard {
  const [first, last] = [editions[0], editions.at(-1)];
  if (!first || !last || first === last) throw new Error("a scorecard needs two sealed editions or more");
  const methodology = first.index.methodology;
  if (editions.some((edition) => edition.index.methodology !== methodology)) throw new Error("the editions are not of one methodology");
  if (editions.some((edition, at) => at > 0 && edition.day <= editions[at - 1]!.day)) throw new Error("the editions are not in order");
  const prices = first.detail.prices[String(Date.parse(first.index.generatedAt))];
  if (!prices) throw new Error(`the edition of ${first.day} does not hold its own prices`);

  /** What a token's pools held at a run, at the first edition's prices. No entry for that run: no money. */
  const moneyAt = (edition: ScoredEdition, contract: string, at = Date.parse(edition.index.generatedAt)) =>
    valueAt(edition.detail.amounts[contract]?.find(([time]) => time === at)?.[1] ?? {}, prices);
  const fallBetween = (then: ScoredEdition, now: ScoredEdition, grades: Map<string, TokenGrade>, [contract, symbol, , , from]: NearTokenIndex["rows"][number]): Fall => ({
    contract,
    symbol,
    from,
    to: grades.get(contract) ?? "gone",
    moneyThenUsd: Math.round(moneyAt(then, contract)),
    moneyNowUsd: Math.round(moneyAt(now, contract)),
  });
  const gradesOf = (edition: ScoredEdition) => new Map(edition.index.rows.map((row) => [row[0], row[4]] as const));

  const byGrade = Object.fromEntries(GRADES.map((grade) => [grade, { tokens: 0, lostHalf: 0, lostNearlyAll: 0 }])) as Scorecard["byGrade"];
  const misses: Fall[] = [];
  const lastGrades = gradesOf(last);
  for (const row of first.index.rows) {
    const [then, now] = [moneyAt(first, row[0]), moneyAt(last, row[0])];
    if (then < MIN_MONEY_USD) continue;
    const count = byGrade[row[4]];
    count.tokens += 1;
    if (now >= then * LOST) continue;
    count.lostHalf += 1;
    if (now < then * 0.1) count.lostNearlyAll += 1;
    if (GRADES.indexOf(row[4]) <= GRADES.indexOf("C")) misses.push(fallBetween(first, last, lastGrades, row));
  }

  const fallsByReason: Scorecard["fallsByReason"] = {};
  const suddenFalls: Scorecard["suddenFalls"] = [];
  for (const [at, now] of editions.entries()) {
    if (at === 0) continue;
    const then = editions[at - 1]!;
    for (const { from, to, reason } of Object.values(now.index.changes?.tokens ?? {})) {
      if (GRADES.indexOf(to) > GRADES.indexOf(from)) fallsByReason[reason] = (fallsByReason[reason] ?? 0) + 1;
    }
    const grades = gradesOf(now);
    for (const row of then.index.rows) {
      if (row[4] === "F") continue;
      const before = moneyAt(then, row[0]);
      if (moneyAt(now, row[0]) >= before * LOST) continue;
      const runs = (now.detail.amounts[row[0]] ?? []).map(([time]) => time);
      const gone = runs.findIndex((time) => moneyAt(now, row[0], time) < before * LOST);
      const seen = gone > 0 ? runs[gone - 1]! : Date.parse(then.index.generatedAt);
      const missed = gone >= 0 ? runs[gone]! : Date.parse(now.index.generatedAt);
      suddenFalls.push({ day: now.day, ...fallBetween(then, now, grades, row), seenWithinHours: Math.round(((missed - seen) / HOUR) * 10) / 10 });
    }
  }

  const symbols = new Map(last.index.rows.map((row) => [row[0], row[1]] as const));
  const compared = new Map<string, Apart>();
  for (const [contract, quote] of editions.flatMap((edition) => Object.entries(edition.quotes?.quotes ?? {}))) {
    const token = compared.get(contract) ?? { contract, symbol: symbols.get(contract) ?? contract, gradeTooHigh: 0, gradeTooLow: 0, noRoute: 0 };
    compared.set(contract, token);
    if (!quote.disagrees) continue;
    if (quote.impliedGrade === null) token.noRoute += 1;
    else if (GRADES.indexOf(quote.impliedGrade) > GRADES.indexOf(quote.grade)) token.gradeTooHigh += 1;
    else token.gradeTooLow += 1;
  }
  const apart = [...compared.values()].filter((token) => token.gradeTooHigh + token.gradeTooLow + token.noRoute > 0);

  const days = Math.max(1, Math.round((Date.parse(last.day) - Date.parse(first.day)) / (24 * HOUR)));
  return {
    methodology,
    from: { day: first.day, fingerprint: first.fingerprint },
    to: { day: last.day, fingerprint: last.fingerprint },
    editions: editions.length,
    byGrade,
    grades: gradeMigration(first.index, last.index, days, first.day).matrix,
    misses: misses.sort((left, right) => right.moneyThenUsd - left.moneyThenUsd),
    fallsByReason,
    suddenFalls,
    secondOpinion: { tokens: compared.size, agreed: compared.size - apart.length, apart },
  };
}
