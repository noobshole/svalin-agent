import type { RiskFinding, RiskGrade, RiskReport } from "@svalin-agent/shared";
import Link from "next/link";

import { cn } from "@/lib/utils/cn";
import { formatPct, formatUsd, typeset } from "@/lib/utils/formatting";

/** "26 Oct 2026, 06:30 UTC": when a report or check was made. */
export function checkedAt(iso: string) {
  return `${new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}

/* Colour only carries meaning here: the grade and finding severity. */
const gradeFill: Record<RiskGrade, string> = {
  A: "bg-riskLow",
  B: "bg-riskLow",
  C: "bg-riskMedium",
  D: "bg-riskHigh",
  F: "bg-riskHigh",
};
const severityStyle: Record<RiskFinding["severity"], { label: string; text: string }> = {
  high: { label: "High", text: "text-riskHigh" },
  medium: { label: "Medium", text: "text-riskMedium" },
  low: { label: "Low", text: "text-mutedForeground" },
  info: { label: "Info", text: "text-mutedForeground" },
};

function exposureSlices(metrics: RiskReport["metrics"]) {
  return [
    { label: "Native", value: metrics.nativePct, tone: "bg-exposure1" },
    { label: "Liquid staking", value: metrics.liquidStakingPct, tone: "bg-exposure2" },
    { label: "Majors", value: metrics.majorPct, tone: "bg-exposure3" },
    { label: "Stablecoins", value: metrics.stablecoinPct, tone: "bg-exposure4" },
    { label: "Memecoins", value: metrics.memePct, tone: "bg-riskMedium" },
    { label: "Long-tail", value: metrics.longTailPct, tone: "bg-riskHigh" },
  ];
}

/** The sentence that goes with a grade. */
export function gradeSentence(report: RiskReport) {
  const { level, score } = report;
  if (!level || score === null) return "Not graded, because nothing it holds has a price. A new wallet and a mistyped address both look like this.";
  return `Risk score ${score} out of 100, which is ${level}.`;
}

/** 0 (safest) to 100 (riskiest), with ticks at the grade boundaries. */
function ScoreBar({ grade, score }: { grade: RiskGrade; score: number }) {
  return (
    <div aria-label={`Risk score ${score} out of 100`} className="relative h-2 bg-surface2" role="img">
      <div className={cn("h-full", gradeFill[grade])} style={{ width: `${Math.max(score, 2)}%` }} />
      {[20, 40, 60, 80].map((tick) => (
        <span className="absolute top-0 h-full w-0.5 bg-background" key={tick} style={{ left: `${tick}%` }} />
      ))}
    </div>
  );
}

function FindingRow({ finding }: { finding: RiskFinding }) {
  const style = severityStyle[finding.severity];
  return (
    <article className="grid items-baseline gap-x-4 gap-y-1 border-t border-border py-4 sm:grid-cols-[5.5rem_minmax(0,1fr)]">
      <p className={cn("text-sm", style.text)}>{style.label}</p>
      <div className="grid gap-1.5">
        <h3 className="text-lg font-normal">{typeset(finding.title)}</h3>
        <p className="text-sm text-mutedForeground">{typeset(finding.summary)}</p>
        <p className="text-sm">
          <span className="text-mutedForeground">What it means: </span>
          {finding.action ? typeset(finding.action) : <LockedStep />}
        </p>
      </div>
    </article>
  );
}

/**
 * A finding's meaning the free report leaves out. The blurred words are a fixed placeholder, never
 * the real line, which the API does not send in a free report.
 */
function LockedStep() {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span aria-hidden="true" className="select-none text-mutedForeground blur-[3px]">
        If it halved, the wallet would lose about a third of its value
      </span>
      <Link className="link" href="/pricing">
        Shown with Pro
      </Link>
    </span>
  );
}

/** The report's figures, exposure and findings. The page around it shows the seal and the address. */
export function RiskReportView({ report }: { report: RiskReport }) {
  const { metrics, grade, score } = report;
  const unpriced = metrics.unpricedAssetCount;
  const rated = grade !== null && score !== null;
  // A wallet that is not graded has no figures to show, and the line under the heading already says why.
  const findings = rated ? report.findings : report.findings.filter((finding) => finding.id !== "small-portfolio");
  const held = exposureSlices(metrics).filter((slice) => slice.value >= 0.05);
  const stats = [
    { label: "Value", value: formatUsd(metrics.totalValueUsd) },
    ...(typeof metrics.exitValueUsd === "number" && typeof metrics.exitLossPct === "number"
      ? [
          {
            label: "If sold now",
            value: formatUsd(metrics.exitValueUsd),
            sub: metrics.exitLossPct >= 0.5 ? `${formatPct(metrics.exitLossPct)} less` : undefined,
          },
        ]
      : []),
    {
      label: "Biggest risky holding",
      value: metrics.largestVolatilePosition ? formatPct(metrics.largestVolatilePosition.pct) : "None",
      sub: metrics.largestVolatilePosition?.symbol,
    },
    {
      label: "Data coverage",
      value: `${report.dataCoverage}%`,
      sub: unpriced === 0 ? "Every token has a price" : `${unpriced} token${unpriced === 1 ? "" : "s"} without a price`,
    },
  ];

  if (!rated && findings.length === 0 && report.dataSource !== "mock") return null;

  return (
    <div className="grid gap-12">
      {report.dataSource === "mock" ? <p className="notice text-sm text-riskMedium">This copy of the API runs on sample data, so the numbers are made up.</p> : null}

      {rated ? (
        <>
          <ScoreBar grade={grade} score={score} />

          <dl className="border-b border-border">
            {stats.map((stat) => (
              <div className="line" key={stat.label}>
                <dt className="text-mutedForeground">{stat.label}</dt>
                <dd>
                  <span className="text-lg">{stat.value}</span>
                  {stat.sub ? <span className="block text-sm text-mutedForeground [overflow-wrap:anywhere]">{stat.sub}</span> : null}
                </dd>
              </div>
            ))}
          </dl>

          <section className="grid gap-4">
            <h3 className="text-2xl font-light">What it holds</h3>
            <div className="flex h-3 gap-0.5 bg-surface2">
              {held.map((slice) => (
                <div className={slice.tone} key={slice.label} style={{ width: `${slice.value}%` }} title={`${slice.label} ${formatPct(slice.value)}`} />
              ))}
            </div>
            <ul className="grid gap-x-[var(--gap)] sm:grid-cols-2">
              {held.map((slice) => (
                <li className="line !grid-cols-[auto_minmax(0,1fr)_auto] !gap-x-2" key={slice.label}>
                  <span aria-hidden="true" className={cn("h-2.5 w-2.5 self-center", slice.tone)} />
                  <span className="text-mutedForeground">{slice.label}</span>
                  <span>{formatPct(slice.value)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}

      {findings.length > 0 ? (
        <section className="grid gap-4">
          <h3 className="text-2xl font-light">
            Findings <span className="dim">{findings.length}</span>
          </h3>
          <div className="border-b border-border">
            {findings.map((finding) => (
              <FindingRow finding={finding} key={finding.id} />
            ))}
          </div>
        </section>
      ) : rated ? (
        <p className="text-mutedForeground">Nothing to flag.</p>
      ) : null}
    </div>
  );
}
