import type { IntentsQuotes, NearTokenIndex, TokenGrade } from "@svalin-agent/shared";
import { describe, expect, it } from "vitest";

import { scorecard, type ScoredEdition } from "../src/ratings/scorecard.js";

const DAY = 86_400_000;
const START = Date.parse("2026-12-01T02:00:00.000Z");
const NEAR = "wrap.near";

type Token = [contract: string, near: number, grade: TokenGrade];
type Quote = IntentsQuotes["quotes"][string];

/** An edition sealed `day` days after the first, NEAR at `price`, each token with that much NEAR in its pools. */
function edition(day: number, price: number, tokens: Token[], more: { changes?: NonNullable<NearTokenIndex["changes"]>["tokens"]; quotes?: Record<string, Quote>; earlier?: [hours: number, contract: string, near: number][] } = {}): ScoredEdition {
  const at = START + day * DAY;
  const generatedAt = new Date(at).toISOString();
  const name = generatedAt.slice(0, 10);
  const amounts = Object.fromEntries(
    tokens.map(([contract, near]) => [
      contract,
      [...(more.earlier ?? []).filter(([, token]) => token === contract).map(([hours, , units]) => [at - hours * 3_600_000, { [NEAR]: units }] as [number, Record<string, number>]), [at, { [NEAR]: near }] as [number, Record<string, number>]],
    ]),
  );
  return {
    day: name,
    fingerprint: `print-${name}`,
    index: {
      generatedAt,
      methodology: "near-token-backing-v2",
      counts: { A: 0, B: 0, C: 0, D: 0, F: 0 },
      rows: tokens.map(([contract, near, grade]) => [contract, contract.split(".")[0]!.toUpperCase(), 1, Math.round(near * price), grade, null, null, null]),
      changes: { since: name, sinceGeneratedAt: generatedAt, sinceFingerprint: "x", sinceMethodology: "near-token-backing-v2", tokens: more.changes ?? {} },
    } as NearTokenIndex,
    detail: { prices: { [String(at)]: { [NEAR]: price } }, amounts },
    quotes: more.quotes ? ({ quotes: more.quotes } as unknown as IntentsQuotes) : null,
  };
}

const quote = (grade: TokenGrade, impliedGrade: TokenGrade | null, disagrees: boolean) => ({ grade, impliedGrade, disagrees, fetchesUsd: null, lossPct: null }) as Quote;

describe("the monthly scorecard", () => {
  it("counts money that left the pools, not a price that fell", () => {
    const first = edition(0, 4, [["steady.near", 50_000, "B"], ["emptied.near", 40_000, "B"], ["thin.near", 1_000, "D"], ["dust.near", 5, "F"]]);
    // NEAR lost three quarters of its price: every grade falls, and only two tokens lost their money.
    const last = edition(30, 1, [["steady.near", 50_000, "C"], ["emptied.near", 200, "F"], ["thin.near", 400, "F"], ["dust.near", 0, "F"]]);
    const card = scorecard([first, last]);
    expect(card.byGrade).toEqual({
      A: { tokens: 0, lostHalf: 0, lostNearlyAll: 0 },
      B: { tokens: 2, lostHalf: 1, lostNearlyAll: 1 },
      C: { tokens: 0, lostHalf: 0, lostNearlyAll: 0 },
      D: { tokens: 1, lostHalf: 1, lostNearlyAll: 0 },
      F: { tokens: 0, lostHalf: 0, lostNearlyAll: 0 },
    });
    expect(card.misses).toEqual([{ contract: "emptied.near", symbol: "EMPTIED", from: "B", to: "F", moneyThenUsd: 160_000, moneyNowUsd: 800 }]);
    expect(card.grades.B).toMatchObject({ C: 1, F: 1 });
    expect(card).toMatchObject({ editions: 2, from: { day: "2026-12-01", fingerprint: "print-2026-12-01" }, to: { day: "2026-12-31" } });
  });

  it("calls a token that is gone from the Index a miss, and one that lost exactly half not", () => {
    const card = scorecard([edition(0, 4, [["gone.near", 50_000, "B"], ["half.near", 50_000, "B"]]), edition(1, 4, [["half.near", 25_000, "B"]])]);
    expect(card.misses.map(({ symbol, to, moneyNowUsd }) => [symbol, to, moneyNowUsd])).toEqual([["GONE", "gone", 0]]);
  });

  it("finds the money that left between two editions even when it came back, and how soon a run saw it", () => {
    const card = scorecard([
      edition(0, 4, [["bounce.near", 50_000, "B"]]),
      edition(1, 4, [["bounce.near", 10_000, "C"]], { changes: { "bounce.near": { from: "B", to: "C", reason: "money-out" } }, earlier: [[9, "bounce.near", 50_000], [4.5, "bounce.near", 9_000]] }),
      edition(2, 4, [["bounce.near", 50_000, "B"]], { changes: { "bounce.near": { from: "C", to: "B", reason: "money-in" } } }),
    ]);
    expect(card.misses).toEqual([]);
    expect(card.suddenFalls).toEqual([{ day: "2026-12-02", contract: "bounce.near", symbol: "BOUNCE", from: "B", to: "C", moneyThenUsd: 200_000, moneyNowUsd: 40_000, seenWithinHours: 4.5 }]);
    // Only falls are counted, by their reason.
    expect(card.fallsByReason).toEqual({ "money-out": 1 });
  });

  it("names the tokens NEAR Intents disagrees on, whichever way", () => {
    const tokens: Token[] = [["fine.near", 50_000, "B"], ["harsh.near", 100, "F"], ["kind.near", 50_000, "B"], ["stuck.near", 50_000, "B"]];
    const quotes = { "fine.near": quote("B", "C", false), "harsh.near": quote("F", "B", true), "kind.near": quote("B", "D", true), "stuck.near": quote("B", null, true) };
    const { secondOpinion } = scorecard([edition(0, 4, tokens, { quotes }), edition(1, 4, tokens, { quotes: { ...quotes, "kind.near": quote("B", "B", false) } }), edition(2, 4, tokens)]);
    expect(secondOpinion).toMatchObject({ tokens: 4, agreed: 1 });
    expect(secondOpinion.apart.map(({ symbol, gradeTooHigh, gradeTooLow, noRoute }) => [symbol, gradeTooHigh, gradeTooLow, noRoute])).toEqual([["HARSH", 0, 2, 0], ["KIND", 1, 0, 0], ["STUCK", 0, 0, 2]]);
  });

  it("refuses one edition, two methodologies, and editions out of order", () => {
    const [first, second] = [edition(0, 4, []), edition(1, 4, [])];
    expect(() => scorecard([first])).toThrow("two sealed editions");
    expect(() => scorecard([second, first])).toThrow("not in order");
    expect(() => scorecard([first, { ...second, index: { ...second.index, methodology: "near-token-backing-v3" } }])).toThrow("one methodology");
  });
});
