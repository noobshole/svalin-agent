import type { RiskGrade } from "@svalin-agent/shared";

/** The text colour of a grade from A to F, for a wallet or a token. Kept out of "use client" files so every page can read it. */
export const gradeTone: Record<RiskGrade, string> = {
  A: "text-riskLow",
  B: "text-riskLow",
  C: "text-riskMedium",
  D: "text-riskHigh",
  F: "text-riskHigh",
};
