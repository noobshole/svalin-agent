// Run with `node --test` (Node strips the types from scan-labels.ts); no test library needed.
import assert from "node:assert/strict";
import { test } from "node:test";

import { ageLabel, gradeLabel } from "./scan-labels.ts";

test("a wallet's grade is labelled Portfolio", () => {
  assert.deepEqual(gradeLabel({ report: { grade: "C" }, reportProblem: null }), { kind: "portfolio", heading: "Portfolio", grade: "C" });
});

test("a token's grade is labelled Index grade, never Portfolio", () => {
  const label = gradeLabel({
    report: null,
    reportProblem: { token: { grade: "A", edition: { generatedAt: "2026-11-30T06:00:00.000Z", methodology: "near-token-backing-v1" } } },
  });
  assert.deepEqual(label, { kind: "index", heading: "Index grade", grade: "A" });
});

test("a program or an ungraded token shows no grade and no portfolio", () => {
  assert.deepEqual(gradeLabel({ report: null, reportProblem: {} }), { kind: "none", heading: "No portfolio" });
  assert.deepEqual(gradeLabel({ report: null, reportProblem: { token: { grade: null } } }), { kind: "none", heading: "No portfolio" });
  assert.deepEqual(gradeLabel({ report: null, reportProblem: null }), { kind: "none", heading: "No portfolio" });
});

test("a wallet with nothing priced keeps its Portfolio heading without a grade", () => {
  assert.deepEqual(gradeLabel({ report: { grade: null }, reportProblem: null }), { kind: "none", heading: "Portfolio" });
});

test("edition age reads in minutes, hours, then days", () => {
  const now = Date.parse("2026-11-30T12:00:00.000Z");
  assert.equal(ageLabel("2026-11-30T11:59:00.000Z", now), "1 minute ago");
  assert.equal(ageLabel("2026-11-30T09:00:00.000Z", now), "3 hours ago");
  assert.equal(ageLabel("2026-11-28T00:00:00.000Z", now), "3 days ago");
  assert.equal(ageLabel("2026-11-30T13:00:00.000Z", now), "0 minutes ago");
});
