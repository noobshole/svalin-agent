import type { RiskGrade, RiskReport, TokenGrade, TokenNotice } from "@svalin-agent/shared";

/*
 * What the grade beside a scan means. A wallet's grade is about the money it holds; a token's grade is
 * the Svalin Index grade for how sellable it is. The two must never share a label, and neither belongs
 * in the verdict badge, which answers only allow, caution or block.
 *
 * Kept free of React and path aliases so `node --test` can run it as it is.
 */

export type GradeLabel =
  | { kind: "portfolio"; heading: "Portfolio"; grade: RiskGrade }
  | { kind: "index"; heading: "Index grade"; grade: TokenGrade }
  | { kind: "none"; heading: "Portfolio" | "No portfolio" };

type ScanParts = {
  report: Pick<RiskReport, "grade"> | null;
  reportProblem: { token?: Pick<TokenNotice, "grade"> } | null;
};

export function gradeLabel(scan: ScanParts): GradeLabel {
  if (scan.report?.grade) return { kind: "portfolio", heading: "Portfolio", grade: scan.report.grade };
  const token = scan.reportProblem?.token;
  if (token?.grade) return { kind: "index", heading: "Index grade", grade: token.grade };
  // A wallet with nothing priced still has a portfolio; a token or a program has none.
  return { kind: "none", heading: scan.report ? "Portfolio" : "No portfolio" };
}

/** "12 minutes ago", "3 hours ago", "2 days ago": how old an Index edition is, so a stale one is obvious. */
export function ageLabel(generatedAt: string, now: number = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(generatedAt)) / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} days ago`;
}
