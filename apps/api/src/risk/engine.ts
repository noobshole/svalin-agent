import {
  RISK_METHODOLOGY_VERSION,
  riskReportSchema,
  type PortfolioAsset,
  type PortfolioOverview,
  type RiskFinding,
  type RiskGrade,
  type RiskLevel,
  type RiskReport,
  type RiskSeverity,
  type SupportedChainKey,
  type TokenGrade,
} from "@svalin-agent/shared";

const NATIVE_SYMBOL: Record<SupportedChainKey, string> = { solana: "SOL", near: "NEAR" };

/**
 * Svalin's risk engine. Deterministic by design: every number in a report is computed
 * here from holdings, never produced by a language model. See docs/RISK_METHODOLOGY.md.
 *
 * Every line of a report states a fact or what would happen, never what to do: no buy, sell or
 * hold calls, no target shares, no products to use. A finding's `action` says what the finding
 * means for this wallet, in its own numbers where it can (tested in risk-engine.test.ts).
 */

export const THRESHOLDS = {
  concentrationPct: 40,
  stableBufferPct: 10,
  longTailPct: 20,
  memePct: 15,
  idleNativePct: 20,
  idleStablePct: 50,
  unpricedCount: 5,
  smallPortfolioUsd: 50,
  exitCostPct: 5,
} as const;

const WEIGHTS = { concentration: 45, stableBuffer: 20, longTail: 35 } as const;

/**
 * How much a long-tail token counts toward the long-tail term, by its Svalin Index liquidity grade:
 * a token with real money behind it is less of a long shot than one with none. A token without a
 * grade (Solana, or the Index unreadable) counts in full, like F. Curated memecoins count 0.6.
 */
export const LONG_TAIL_GRADE_WEIGHT: Record<TokenGrade, number> = { A: 0.25, B: 0.4, C: 0.6, D: 0.85, F: 1 };
const MEME_WEIGHT = 0.6;

type Exposure = { key: string; label: string; valueUsd: number; volatile: boolean };

export function buildRiskReport(overview: PortfolioOverview, now: Date = new Date()): RiskReport {
  const assets = overview.assets.filter((asset) => asset.priceUsd !== null && asset.valueUsd > 0);
  const total = assets.reduce((sum, asset) => sum + asset.valueUsd, 0);
  const pricedAssetCount = assets.length;
  const unpricedAssetCount = overview.unpricedAssetCount;
  const dataCoverage =
    pricedAssetCount + unpricedAssetCount === 0
      ? 0
      : Math.round((100 * pricedAssetCount) / (pricedAssetCount + unpricedAssetCount));

  const pctOf = (value: number) => (total === 0 ? 0 : (value / total) * 100);
  const categoryPct = (category: PortfolioAsset["category"]) =>
    pctOf(assets.filter((asset) => asset.category === category).reduce((sum, asset) => sum + asset.valueUsd, 0));

  const stablecoinPct = categoryPct("stablecoin");
  const nativePct = categoryPct("native");
  const liquidStakingPct = categoryPct("liquid-staking");
  const majorPct = categoryPct("major");
  const memePct = categoryPct("meme");
  const longTailPct = categoryPct("long-tail");
  const gradedLongTailPct = pctOf(
    assets
      .filter((asset) => asset.category === "long-tail")
      .reduce((sum, asset) => sum + asset.valueUsd * LONG_TAIL_GRADE_WEIGHT[asset.liquidityGrade ?? "F"], 0),
  );

  const largest = assets[0] ?? null;
  const exposures = groupExposures(assets);
  const largestVolatile = exposures.filter((exposure) => exposure.volatile).sort((a, b) => b.valueUsd - a.valueUsd)[0];

  const hhi = assets.reduce((sum, asset) => sum + pctOf(asset.valueUsd) ** 2, 0);

  // Exit value needs every position's market depth; one unknown makes the total unknown.
  const exitKnown = total > 0 && assets.every((asset) => typeof asset.exitValueUsd === "number");
  const exit = exitKnown ? assets.reduce((sum, asset) => sum + (asset.exitValueUsd ?? 0), 0) : null;

  const metrics: RiskReport["metrics"] = {
    totalValueUsd: round(total, 2),
    pricedAssetCount,
    unpricedAssetCount,
    largestPosition: largest ? { symbol: largest.symbol, pct: round(pctOf(largest.valueUsd), 2) } : null,
    largestVolatilePosition: largestVolatile
      ? { symbol: largestVolatile.label, pct: round(pctOf(largestVolatile.valueUsd), 2) }
      : null,
    hhi: round(Math.min(hhi, 10_000), 0),
    effectivePositions: hhi > 0 ? round(10_000 / hhi, 2) : 0,
    stablecoinPct: round(stablecoinPct, 2),
    nativePct: round(nativePct, 2),
    liquidStakingPct: round(liquidStakingPct, 2),
    majorPct: round(majorPct, 2),
    memePct: round(memePct, 2),
    longTailPct: round(longTailPct, 2),
    exitValueUsd: exit === null ? null : round(Math.min(exit, total), 2),
    exitLossPct: exit === null ? null : round(Math.max(0, Math.min(100, pctOf(total - exit))), 2),
  };

  const breakdown =
    total === 0
      ? { concentration: 0, stableBuffer: 0, longTail: 0 }
      : {
          concentration: round(WEIGHTS.concentration * ramp(metrics.largestVolatilePosition?.pct ?? 0, 30, 80), 1),
          stableBuffer: round(WEIGHTS.stableBuffer * ramp(15 - stablecoinPct, 0, 15), 1),
          longTail: round(WEIGHTS.longTail * ramp(gradedLongTailPct + MEME_WEIGHT * memePct, 0, 50), 1),
        };

  // A wallet with nothing priced has nothing to score. It gets no grade rather than an A, which
  // would read as "safe" for a fresh or spam-only wallet.
  const score = total === 0 ? null : clampInt(breakdown.concentration + breakdown.stableBuffer + breakdown.longTail, 0, 100);
  const findings = buildFindings({ metrics, total, dataCoverage, chain: overview.chain, hiddenNames: overview.hiddenNameCount ?? 0 });

  return riskReportSchema.parse({
    wallet: overview.wallet,
    chain: overview.chain,
    score,
    grade: score === null ? null : gradeFor(score),
    level: score === null ? null : levelFor(score),
    breakdown,
    metrics,
    findings,
    dataCoverage,
    dataSource: overview.dataSource,
    methodologyVersion: RISK_METHODOLOGY_VERSION,
    generatedAt: now.toISOString(),
  });
}

/**
 * Native, wrapped and staked versions of the same asset are one economic exposure.
 * 40% SOL + 30% JitoSOL is a 70% SOL bet, not two 35% positions; likewise NEAR + stNEAR.
 */
function groupExposures(assets: PortfolioAsset[]): Exposure[] {
  const groups = new Map<string, Exposure & { staked: boolean }>();
  for (const asset of assets) {
    const pooled = asset.category === "native" || asset.category === "liquid-staking";
    const underlying = NATIVE_SYMBOL[asset.chain];
    const key = pooled ? `underlying:${underlying}` : `${asset.chain}:${asset.tokenAddress}`;
    const group = groups.get(key) ?? {
      key,
      label: pooled ? underlying : asset.symbol,
      valueUsd: 0,
      volatile: asset.category !== "stablecoin",
      staked: false,
    };
    group.valueUsd += asset.valueUsd;
    group.staked ||= asset.category === "liquid-staking";
    groups.set(key, group);
  }
  return [...groups.values()].map(({ staked, ...exposure }) => ({
    ...exposure,
    label: staked ? `${exposure.label} (incl. staked)` : exposure.label,
  }));
}

type FindingInput = {
  metrics: RiskReport["metrics"];
  total: number;
  dataCoverage: number;
  chain: PortfolioOverview["chain"];
  /** Tokens named to give their reader orders (see lib/text.ts). */
  hiddenNames: number;
};

function buildFindings({ metrics, total, dataCoverage, chain, hiddenNames }: FindingInput): RiskFinding[] {
  const findings: RiskFinding[] = [];
  const conf = (value: number, threshold: number) => confidence(value, threshold, dataCoverage);
  const pct = (value: number) => `${value.toFixed(1)}%`;

  if (total === 0) {
    // A wallet holding only unpriced tokens is usually a spam target, so say so.
    return [
      ...(metrics.unpricedAssetCount >= THRESHOLDS.unpricedCount ? [unpricedFinding(metrics, chain)] : []),
      {
        id: "small-portfolio",
        kind: "small-portfolio",
        severity: "info",
        title: "No priced holdings found",
        summary: "Svalin found no tokens with a reliable price in this wallet, so it has no score or grade.",
        action: "A wallet needs at least one token with a reliable price to get a grade. A new wallet, an empty one and a mistyped address all look like this.",
        value: 0,
        threshold: THRESHOLDS.smallPortfolioUsd,
        confidence: 100,
      },
    ];
  }

  const top = metrics.largestVolatilePosition;
  if (top && top.pct >= THRESHOLDS.concentrationPct) {
    findings.push({
      id: "concentration",
      kind: "concentration",
      severity: top.pct >= 70 ? "high" : top.pct >= 55 ? "medium" : "low",
      title: `${top.symbol} is ${pct(top.pct)} of the portfolio`,
      summary: `With more than ${THRESHOLDS.concentrationPct}% in one volatile token, that token's price decides most of what the wallet is worth. Overall the money is spread like ${metrics.effectivePositions.toFixed(1)} equal holdings.`,
      action: `If ${top.symbol.replace(" (incl. staked)", "")} halved and nothing else moved, the wallet would lose about ${pct(top.pct / 2)} of its value.`,
      value: top.pct,
      threshold: THRESHOLDS.concentrationPct,
      confidence: conf(top.pct, THRESHOLDS.concentrationPct),
    });
  }

  if (metrics.longTailPct >= THRESHOLDS.longTailPct) {
    findings.push({
      id: "long-tail-exposure",
      kind: "long-tail-exposure",
      severity: severityBands(metrics.longTailPct, [30, 40]),
      title: `${pct(metrics.longTailPct)} is in long-tail tokens`,
      summary:
        "These are tokens outside Svalin's list of stablecoins, liquid staking tokens and major coins. Many are hard to sell, have large unlocks coming, or get abandoned by the people who made them." +
        (chain === "near" ? " On NEAR, each one counts toward the score by its Svalin Index grade, less if it has real backing and in full if it has none." : ""),
      action:
        `If these tokens became worthless, the wallet would lose ${pct(metrics.longTailPct)} of its value.` +
        (chain === "near" ? " Each one's Svalin Index grade shows how much a $1,000 sale of it would lose." : ""),
      value: metrics.longTailPct,
      threshold: THRESHOLDS.longTailPct,
      confidence: conf(metrics.longTailPct, THRESHOLDS.longTailPct),
    });
  }

  if (metrics.memePct >= THRESHOLDS.memePct) {
    findings.push({
      id: "meme-exposure",
      kind: "meme-exposure",
      severity: severityBands(metrics.memePct, [30, 50]),
      title: `${pct(metrics.memePct)} is in memecoins`,
      summary: "Even the biggest memecoins, which are easy to sell, often fall 50 to 80% within weeks.",
      action: `A 50% fall in them would cost the wallet about ${pct(metrics.memePct / 2)}, and an 80% fall about ${pct(metrics.memePct * 0.8)}.`,
      value: metrics.memePct,
      threshold: THRESHOLDS.memePct,
      confidence: conf(metrics.memePct, THRESHOLDS.memePct),
    });
  }

  if (metrics.stablecoinPct < THRESHOLDS.stableBufferPct && total >= 100) {
    findings.push({
      id: "stable-buffer",
      kind: "stable-buffer",
      severity: metrics.stablecoinPct < 5 ? "medium" : "low",
      // Below 0.05% the share would print as "0.0%", which reads like a glitch.
      title:
        metrics.stablecoinPct === 0
          ? "No stablecoins held"
          : metrics.stablecoinPct < 0.05
            ? "Almost nothing held in stablecoins"
            : `Only ${pct(metrics.stablecoinPct)} held in stablecoins`,
      summary: "Without stablecoins, paying a fee or covering a loss means selling a token whose price moves, often at a bad time.",
      action:
        metrics.stablecoinPct === 0
          ? "All of the wallet moves with token prices."
          : metrics.stablecoinPct < 0.05
            ? "Almost all of the wallet moves with token prices."
            : `The other ${pct(100 - metrics.stablecoinPct)} of the wallet moves with token prices.`,
      value: metrics.stablecoinPct,
      threshold: THRESHOLDS.stableBufferPct,
      confidence: conf(metrics.stablecoinPct, THRESHOLDS.stableBufferPct),
    });
  }

  if (metrics.nativePct >= THRESHOLDS.idleNativePct && metrics.liquidStakingPct < metrics.nativePct * 0.25) {
    const native = NATIVE_SYMBOL[chain];
    findings.push({
      id: "lst-opportunity",
      kind: "lst-opportunity",
      severity: "info",
      title: `${pct(metrics.nativePct)} is unstaked ${native}`,
      summary: `A liquid staking token follows the ${native} price like plain ${native} does, but it also earns staking rewards and can still be sent or sold.`,
      action: `Plain ${native} earns no staking rewards. ${
        metrics.liquidStakingPct === 0
          ? "None of the wallet is in liquid staking tokens."
          : `${pct(metrics.liquidStakingPct)} of the wallet is in liquid staking tokens.`
      }`,
      value: metrics.nativePct,
      threshold: THRESHOLDS.idleNativePct,
      confidence: conf(metrics.nativePct, THRESHOLDS.idleNativePct),
    });
  }

  if (metrics.stablecoinPct >= THRESHOLDS.idleStablePct) {
    findings.push({
      id: "idle-stablecoins",
      kind: "idle-stablecoins",
      severity: "info",
      title: `${pct(metrics.stablecoinPct)} is in stablecoins`,
      summary: "Stablecoins hold their price, but on their own they earn nothing and slowly lose value to inflation.",
      action: "Held as they are, they earn no interest. Interest on stablecoins comes from lending them out, which adds the risk of not getting them back.",
      value: metrics.stablecoinPct,
      threshold: THRESHOLDS.idleStablePct,
      confidence: conf(metrics.stablecoinPct, THRESHOLDS.idleStablePct),
    });
  }

  const exitLoss = metrics.exitLossPct;
  if (typeof exitLoss === "number" && typeof metrics.exitValueUsd === "number" && exitLoss >= THRESHOLDS.exitCostPct) {
    findings.push({
      id: "exit-cost",
      kind: "exit-cost",
      severity: severityBands(exitLoss, [10, 25]),
      title: `Selling everything now would fetch about ${usd(metrics.exitValueUsd)}, ${pct(exitLoss)} less`,
      summary:
        "Some positions are large next to the real money in their trading pools, so selling them would push the price down. This assumes each position is sold on its own, at today's pool depth.",
      action: `That is ${usd(Math.round(total) - Math.round(metrics.exitValueUsd))} below the quoted ${usd(total)}. A smaller sale moves the price less.`,
      value: exitLoss,
      threshold: THRESHOLDS.exitCostPct,
      confidence: conf(exitLoss, THRESHOLDS.exitCostPct),
    });
  }

  if (hiddenNames > 0) {
    findings.push({
      id: "hidden-instructions",
      kind: "hidden-instructions",
      severity: "medium",
      title: `${hiddenNames} token${hiddenNames === 1 ? " is" : "s are"} named to give orders to whoever reads ${hiddenNames === 1 ? "it" : "them"}`,
      summary:
        "Their names contain instructions, links or encoded text meant for whoever reads them, often an AI agent. It is a known way to trick agents into paying or signing. Svalin shows them as [hidden name].",
      action: "The trick works only when the reader acts on the text in a name, opens its links or swaps the tokens.",
      value: hiddenNames,
      threshold: 0,
      confidence: 100,
    });
  }

  if (metrics.unpricedAssetCount >= THRESHOLDS.unpricedCount) {
    findings.push(unpricedFinding(metrics, chain));
  }

  if (total < THRESHOLDS.smallPortfolioUsd) {
    findings.push({
      id: "small-portfolio",
      kind: "small-portfolio",
      severity: "info",
      title: `Small portfolio ($${total.toFixed(2)})`,
      summary: "On a small balance, one small trade moves the percentages a lot, so this report is a rough guide.",
      action: "On a larger balance, the same trade moves these percentages far less.",
      value: round(total, 2),
      threshold: THRESHOLDS.smallPortfolioUsd,
      confidence: 100,
    });
  }

  const order: Record<RiskSeverity, number> = { high: 0, medium: 1, low: 2, info: 3 };
  return findings.sort((left, right) => order[left.severity] - order[right.severity]);
}

function unpricedFinding(metrics: RiskReport["metrics"], chain: PortfolioOverview["chain"]): RiskFinding {
  return {
    id: "unpriced-holdings",
    kind: "unpriced-holdings",
    severity: "low",
    title: `${metrics.unpricedAssetCount} tokens have no market price`,
    summary:
      "Tokens with no price are usually spam sent to the wallet. Swapping them or visiting the sites they link to is a common way wallets get drained.",
    action:
      chain === "solana"
        ? "Burning them and closing their token accounts returns each account's rent deposit, about 0.002 SOL."
        : "Calling an unknown token's contract runs whatever code its maker wrote.",
    value: metrics.unpricedAssetCount,
    threshold: THRESHOLDS.unpricedCount,
    confidence: 100,
  };
}

/**
 * confidence = coverageFactor x distanceFactor
 *  - distanceFactor: 0.6 right at the threshold, rising to 1.0 once the value is a full
 *    threshold-width away from it.
 *  - coverageFactor: 0.7 + 0.3 x dataCoverage, so unpriced spam can dent but not erase it.
 */
export function confidence(value: number, threshold: number, dataCoverage: number): number {
  const distance = threshold === 0 ? 1 : Math.min(1, Math.abs(value - threshold) / threshold);
  const coverageFactor = 0.7 + 0.3 * (dataCoverage / 100);
  return clampInt(100 * coverageFactor * (0.6 + 0.4 * distance), 0, 100);
}

function severityBands(value: number, [medium, high]: [number, number]): RiskSeverity {
  if (value >= high) return "high";
  if (value >= medium) return "medium";
  return "low";
}

export function gradeFor(score: number): RiskGrade {
  if (score <= 20) return "A";
  if (score <= 40) return "B";
  if (score <= 60) return "C";
  if (score <= 80) return "D";
  return "F";
}

export function levelFor(score: number): RiskLevel {
  if (score <= 25) return "low";
  if (score <= 50) return "moderate";
  if (score <= 75) return "elevated";
  return "high";
}

/** Linear 0..1 ramp between `from` and `to`. */
function ramp(value: number, from: number, to: number) {
  if (value <= from) return 0;
  if (value >= to) return 1;
  return (value - from) / (to - from);
}

function clampInt(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function usd(value: number) {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function round(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
