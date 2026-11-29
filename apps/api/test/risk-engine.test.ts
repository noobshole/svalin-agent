import type { PortfolioOverview, TokenGrade } from "@svalin-agent/shared";
import { describe, expect, it } from "vitest";

import { templateBrief } from "../src/narrate/narrator.js";
import { buildRiskReport, confidence, gradeFor, levelFor } from "../src/risk/engine.js";
import { MockPortfolioSource } from "../src/sources/mock-source.js";
import { finaliseAssets } from "../src/sources/portfolio-source.js";
import { SOLANA_WALLET } from "./helpers.js";

const NOW = new Date("2026-10-13T00:00:00.000Z");

function overview(
  holdings: {
    symbol: string;
    category: PortfolioOverview["assets"][number]["category"];
    valueUsd: number;
    address?: string;
    exitValueUsd?: number;
    liquidityGrade?: TokenGrade | null;
  }[],
  unpricedAssetCount = 0,
): PortfolioOverview {
  const { assets, totalValueUsd } = finaliseAssets(
    holdings.map((holding, index) => ({
      chain: "solana",
      tokenAddress: holding.address ?? `Token${String(index).padStart(2, "0")}1111111111111111111111111111`,
      symbol: holding.symbol,
      name: holding.symbol,
      balance: "1",
      priceUsd: holding.valueUsd,
      valueUsd: holding.valueUsd,
      category: holding.category,
      ...(holding.exitValueUsd === undefined ? {} : { exitValueUsd: holding.exitValueUsd }),
      ...(holding.liquidityGrade === undefined ? {} : { liquidityGrade: holding.liquidityGrade }),
    })),
  );
  return {
    wallet: SOLANA_WALLET,
    chain: "solana",
    totalValueUsd,
    assets,
    unpricedAssetCount,
    dataSource: "mock",
    refreshedAt: NOW.toISOString(),
  };
}

describe("exit value", () => {
  it("totals what each position would fetch if sold now, and flags a large haircut", () => {
    const report = buildRiskReport(
      overview([
        { symbol: "NEAR", category: "native", valueUsd: 3000, exitValueUsd: 3000 },
        { symbol: "JAMBO", category: "long-tail", valueUsd: 1000, exitValueUsd: 500 },
      ]),
      NOW,
    );
    expect(report.metrics).toMatchObject({ exitValueUsd: 3500, exitLossPct: 12.5 });
    const finding = report.findings.find((item) => item.kind === "exit-cost");
    expect(finding).toMatchObject({ severity: "medium", value: 12.5, threshold: 5 });
    expect(finding?.title).toBe("Selling everything now would fetch about $3,500, 12.5% less");
    expect(finding?.action).toBe("That is $500 below the quoted $4,000. A smaller sale moves the price less.");
  });

  it("stays silent below 5% and reports nothing when any position's depth is unknown", () => {
    const small = buildRiskReport(
      overview([
        { symbol: "NEAR", category: "native", valueUsd: 3000, exitValueUsd: 3000 },
        { symbol: "REF", category: "long-tail", valueUsd: 100, exitValueUsd: 98 },
      ]),
      NOW,
    );
    expect(small.metrics.exitLossPct).toBeCloseTo(0.06, 2);
    expect(small.findings.some((item) => item.kind === "exit-cost")).toBe(false);

    const unknown = buildRiskReport(
      overview([
        { symbol: "SOL", category: "native", valueUsd: 3000 },
        { symbol: "BONK", category: "meme", valueUsd: 1000, exitValueUsd: 400 },
      ]),
      NOW,
    );
    expect(unknown.metrics).toMatchObject({ exitValueUsd: null, exitLossPct: null });
  });
});

describe("risk engine", () => {
  it("scores a balanced portfolio as low risk with no material findings", () => {
    const report = buildRiskReport(
      overview([
        { symbol: "SOL", category: "native", valueUsd: 3000 },
        { symbol: "USDC", category: "stablecoin", valueUsd: 3000 },
        { symbol: "JUP", category: "major", valueUsd: 2000 },
        { symbol: "JTO", category: "major", valueUsd: 2000 },
      ]),
      NOW,
    );
    expect(report.score).toBeLessThanOrEqual(20);
    expect(report.grade).toBe("A");
    expect(report.findings.filter((finding) => finding.severity !== "info")).toEqual([]);
  });

  it("treats SOL and liquid-staked SOL as one exposure", () => {
    const report = buildRiskReport(
      overview([
        { symbol: "SOL", category: "native", valueUsd: 4000 },
        { symbol: "JitoSOL", category: "liquid-staking", valueUsd: 4000 },
        { symbol: "USDC", category: "stablecoin", valueUsd: 2000 },
      ]),
      NOW,
    );
    expect(report.metrics.largestPosition?.pct).toBe(40);
    expect(report.metrics.largestVolatilePosition).toEqual({ symbol: "SOL (incl. staked)", pct: 80 });
    const concentration = report.findings.find((finding) => finding.kind === "concentration");
    expect(concentration?.severity).toBe("high");
    expect(concentration?.action).toBe("If SOL halved and nothing else moved, the wallet would lose about 40.0% of its value.");
  });

  it("does not flag concentration in stablecoins", () => {
    const report = buildRiskReport(
      overview([
        { symbol: "USDC", category: "stablecoin", valueUsd: 9000 },
        { symbol: "SOL", category: "native", valueUsd: 1000 },
      ]),
      NOW,
    );
    expect(report.findings.some((finding) => finding.kind === "concentration")).toBe(false);
    expect(report.findings.some((finding) => finding.kind === "idle-stablecoins")).toBe(true);
  });

  it("flags heavy long-tail and meme exposure and grades it badly", () => {
    const report = buildRiskReport(
      overview([
        { symbol: "RUGZ", category: "long-tail", valueUsd: 5000 },
        { symbol: "BONK", category: "meme", valueUsd: 3000 },
        { symbol: "WIF", category: "meme", valueUsd: 2000 },
      ]),
      NOW,
    );
    expect(report.grade === "D" || report.grade === "F").toBe(true);
    expect(report.findings.map((finding) => finding.kind)).toEqual(
      expect.arrayContaining(["long-tail-exposure", "meme-exposure", "stable-buffer", "concentration"]),
    );
    expect(report.findings[0].severity).toBe("high");
  });

  it("counts a long-tail token by its liquidity grade: in full with no grade or an F, less with real backing", () => {
    const longTail = (liquidityGrade?: TokenGrade | null) =>
      buildRiskReport(
        overview([
          { symbol: "NEAR", category: "native", valueUsd: 6000 },
          { symbol: "USDC", category: "stablecoin", valueUsd: 1000 },
          { symbol: "HOOT", category: "long-tail", valueUsd: 3000, liquidityGrade },
        ]),
        NOW,
      ).breakdown.longTail;
    // 30% long-tail: 35 x 30/50 = 21 points in full.
    expect(longTail()).toBe(21);
    expect(longTail(null)).toBe(21);
    expect(longTail("F")).toBe(21);
    expect(longTail("D")).toBe(17.9);
    expect(longTail("C")).toBe(12.6);
    expect(longTail("B")).toBe(8.4);
    expect(longTail("A")).toBe(5.3);
    // The exposure itself is still 30%, and still a finding.
    const report = buildRiskReport(
      overview([
        { symbol: "NEAR", category: "native", valueUsd: 6000 },
        { symbol: "USDC", category: "stablecoin", valueUsd: 1000 },
        { symbol: "HOOT", category: "long-tail", valueUsd: 3000, liquidityGrade: "A" },
      ]),
      NOW,
    );
    expect(report.metrics.longTailPct).toBe(30);
    expect(report.findings.some((finding) => finding.kind === "long-tail-exposure")).toBe(true);
    expect(report.methodologyVersion).toBe("2026-11.1");
  });

  it("does not rate a wallet with nothing priced, instead of calling it an A", () => {
    const report = buildRiskReport(overview([], 3), NOW);
    expect(report).toMatchObject({ score: null, grade: null, level: null });
    expect(report.metrics.totalValueUsd).toBe(0);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("small-portfolio");
    expect(report.dataCoverage).toBe(0);
    expect(templateBrief(report, NOW).headline).toBe("Not rated: no priced holdings");
  });

  it("flags a wallet that holds only unpriced tokens", () => {
    const report = buildRiskReport(overview([], 12), NOW);
    expect(report.grade).toBeNull();
    expect(report.findings.map((finding) => finding.kind)).toEqual(["unpriced-holdings", "small-portfolio"]);
    expect(templateBrief(report, NOW).headline).toBe("Not rated: no priced holdings. 12 tokens have no market price");
  });

  it("flags tokens named to give their reader orders, without changing the score", () => {
    const holdings = [
      { symbol: "USDC", category: "stablecoin" as const, valueUsd: 5_000 },
      { symbol: "SOL", category: "native" as const, valueUsd: 5_000 },
    ];
    const clean = buildRiskReport(overview(holdings), NOW);
    const targeted = buildRiskReport({ ...overview(holdings), hiddenNameCount: 2 }, NOW);
    const finding = targeted.findings.find((entry) => entry.kind === "hidden-instructions");
    expect(finding).toMatchObject({ severity: "medium", value: 2, title: "2 tokens are named to give orders to whoever reads them" });
    expect(targeted.score).toBe(clean.score);
    expect(clean.findings.some((entry) => entry.kind === "hidden-instructions")).toBe(false);
  });

  it("is deterministic", async () => {
    const source = new MockPortfolioSource(() => NOW);
    const data = await source.getOverview(SOLANA_WALLET);
    expect(buildRiskReport(data, NOW)).toEqual(buildRiskReport(data, NOW));
  });

  it("derives confidence from distance past threshold and data coverage", () => {
    expect(confidence(40, 40, 100)).toBe(60);
    expect(confidence(80, 40, 100)).toBe(100);
    expect(confidence(80, 40, 0)).toBe(70);
    expect(confidence(60, 40, 100)).toBeGreaterThan(confidence(45, 40, 100));
  });

  it("maps scores to grades and levels at the boundaries", () => {
    expect([0, 20, 21, 40, 41, 60, 61, 80, 81, 100].map(gradeFor).join("")).toBe("AABBCCDDFF");
    expect([25, 26, 50, 51, 75, 76].map(levelFor)).toEqual(["low", "moderate", "moderate", "elevated", "elevated", "high"]);
  });

  it("states facts in every line of every finding, never what to do", () => {
    const wallets: PortfolioOverview[] = [
      // Concentration, long tail, memecoins, no stablecoins, unstaked SOL, exit cost, spam and a hidden name.
      {
        ...overview(
          [
            { symbol: "SOL", category: "native", valueUsd: 6_000, exitValueUsd: 6_000 },
            { symbol: "RUGZ", category: "long-tail", valueUsd: 2_200, exitValueUsd: 500 },
            { symbol: "BONK", category: "meme", valueUsd: 1_800, exitValueUsd: 1_500 },
          ],
          6,
        ),
        hiddenNameCount: 1,
      },
      // A little in stablecoins and some staked.
      overview([
        { symbol: "SOL", category: "native", valueUsd: 6_000 },
        { symbol: "JitoSOL", category: "liquid-staking", valueUsd: 1_000 },
        { symbol: "ETH", category: "major", valueUsd: 2_700 },
        { symbol: "USDC", category: "stablecoin", valueUsd: 300 },
      ]),
      overview([
        { symbol: "USDC", category: "stablecoin", valueUsd: 9_000 },
        { symbol: "SOL", category: "native", valueUsd: 1_000 },
      ]),
      overview([{ symbol: "USDC", category: "stablecoin", valueUsd: 20 }]),
      overview([], 12),
    ];
    const reports = wallets.flatMap((wallet) => [buildRiskReport(wallet, NOW), buildRiskReport({ ...wallet, chain: "near" }, NOW)]);
    const findings = reports.flatMap((report) => report.findings);
    expect(new Set(findings.map((finding) => finding.kind))).toEqual(
      new Set([
        "concentration",
        "long-tail-exposure",
        "meme-exposure",
        "stable-buffer",
        "lst-opportunity",
        "idle-stablecoins",
        "exit-cost",
        "hidden-instructions",
        "unpriced-holdings",
        "small-portfolio",
      ]),
    );

    const lines = [
      ...findings.flatMap((finding) => [finding.title, finding.summary, finding.action ?? ""]),
      ...reports.flatMap((report) => {
        const brief = templateBrief(report, NOW);
        return [brief.headline, brief.summary, ...brief.actions];
      }),
    ];
    const advice = /\b(consider|should|recommend\w*|suggest\w*|you may want|make sure|we advise)\b/i;
    const orders = new Set(
      "keep move sell buy hold decide compare check run treat leave value swap stake size trim rotate take avoid don't do never try use add reduce diversify before cap limit withdraw burn close lend put switch convert rebalance".split(
        " ",
      ),
    );
    for (const line of lines) {
      expect(line, line).not.toMatch(advice);
      for (const sentence of line.split(/(?<=[.!?])\s+/)) {
        const first = sentence.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z']/g, "") ?? "";
        expect(orders.has(first), `starts with an order: ${sentence}`).toBe(false);
      }
    }
  });

  it("says how much of the wallet moves with token prices, without printing 100.0% for a few cents of stablecoins", () => {
    const line = (stable: number) =>
      buildRiskReport(
        overview([
          { symbol: "SOL", category: "native", valueUsd: 10_000 - stable },
          { symbol: "USDC", category: "stablecoin", valueUsd: stable },
        ]),
        NOW,
      ).findings.find((finding) => finding.kind === "stable-buffer")?.action;
    expect(line(0)).toBe("All of the wallet moves with token prices.");
    expect(line(1)).toBe("Almost all of the wallet moves with token prices.");
    expect(line(300)).toBe("The other 97.0% of the wallet moves with token prices.");
  });

  it("allocations always sum to 10,000 bps", () => {
    const { assets } = finaliseAssets(
      [1, 1, 1].map((value, index) => ({
        chain: "solana" as const,
        tokenAddress: `Token${index}11111111111111111111111111111111`,
        symbol: `T${index}`,
        name: `T${index}`,
        balance: "1",
        priceUsd: value,
        valueUsd: value,
        category: "major" as const,
      })),
    );
    expect(assets.reduce((sum, asset) => sum + asset.allocationBps, 0)).toBe(10_000);
  });
});
