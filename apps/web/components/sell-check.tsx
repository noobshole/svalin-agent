"use client";

import type { SellPool, SolanaSellCheck } from "@svalin-agent/shared";
import Link from "next/link";
import { useEffect, useState } from "react";

import { checkedAt } from "@/components/risk-report";
import { getSellCheck, type SellResult } from "@/lib/api";
import type { SealTone } from "@/lib/seal";
import { cn } from "@/lib/utils/cn";
import { formatCompactUsd, formatUsd, typeset } from "@/lib/utils/formatting";

/* Colour only carries meaning here: the verdict and each reason's severity. */
export const sellVerdictStyle: Record<SolanaSellCheck["verdict"], { label: string; text: string; tone: SealTone }> = {
  allow: { label: "Allow", text: "text-riskLow", tone: "green" },
  caution: { label: "Caution", text: "text-riskMedium", tone: "amber" },
  block: { label: "Block", text: "text-riskHigh", tone: "red" },
};

const severityStyle: Record<SolanaSellCheck["reasons"][number]["severity"], { label: string; text: string }> = {
  block: { label: "Block", text: "text-riskHigh" },
  caution: { label: "Caution", text: "text-riskMedium" },
  info: { label: "Info", text: "text-mutedForeground" },
};

const leftOutLabel: Record<Exclude<SellPool["leftOut"], "no-money" | undefined>, string> = {
  emptied: "Emptied, its listing is out of date",
  "newer-than-a-day": "Under a day old, not counted",
  "no-trades-in-24h": "No trades in 24 hours, not counted",
  "too-small": "Too small beside the others, not counted",
};

/** Whether a pool's money counts, and if not, why. A pool's name is chosen by whoever made the token, so a fake can read "USDT / USDC". */
function poolStatus(pool: SellPool) {
  if (pool.counted) return pool.via ? `Counted, sold through ${pool.via.symbol ?? "another token"}` : "Counted";
  if (pool.leftOut === "no-money" || !pool.leftOut) return pool.money ? `Holds no ${pool.money}` : "Its other token is not real SOL, USDC or USDT";
  return leftOutLabel[pool.leftOut];
}

/** The most pools listed under a sell check; the API returns up to 20, plus any it remembered. */
const POOLS_SHOWN = 6;

/** One sentence for the verdict, shown under the address on the scan page. */
export function sellSummary(sell: SolanaSellCheck) {
  const sale = formatUsd(sell.judgedSaleUsd);
  if (sell.verdict === "allow" && sell.listedIssuer) return `A ${sale} sale keeps most of its value. ${sell.listedIssuer.name} keeps the powers listed below, as issuers of tokens like this do.`;
  if (sell.verdict === "allow") return `A ${sale} sale keeps most of its value, and nothing found lets the issuer stop it.`;
  if (sell.verdict === "caution") return `A ${sale} sale works today. Read the reasons before you rely on it.`;
  const blocks = sell.reasons.filter((reason) => reason.severity === "block");
  // Too new is a different answer from fake or empty, and the reasons say what its pools would pay now.
  if (blocks.every((reason) => reason.code === "no-real-money") && sell.reasons.some((reason) => reason.code === "new-pools")) {
    return "Its money sits in pools under a day old, so it is too early to count on selling it.";
  }
  return "Don’t count on selling this token.";
}

/** The sell check for a Solana token mint, or nothing while there is no mint. Null until the answer arrives. */
export function useSellCheck(mint: string | null) {
  const [result, setResult] = useState<SellResult | null>(null);

  useEffect(() => {
    setResult(null);
    if (!mint) return;
    const controller = new AbortController();
    getSellCheck(mint, controller.signal).then(setResult, () => undefined);
    return () => controller.abort();
  }, [mint]);

  return result;
}

/** A Solana token on the scan page: what selling it would really fetch, and whether its issuer can stop the sale. Its verdict is the seal's. */
export function SellCheckSection({ result }: { result: SellResult | null }) {
  return (
    <section aria-label="Selling this token" className="grid gap-6">
      <h2 className="title">Selling this token</h2>

      {result === null ? (
        <div aria-busy="true" aria-label="Reading its pools" className="grid gap-4">
          {[0, 1, 2, 3].map((row) => (
            <div className="h-7 animate-pulse bg-surface2" key={row} />
          ))}
        </div>
      ) : result.ok ? (
        <SellView freeLeft={result.freeLeft} sell={result.sell} />
      ) : (
        <div className="notice">
          <p className="text-lg">{typeset(result.message)}</p>
          {result.hint ? <p className="text-sm text-mutedForeground">{typeset(result.hint)}</p> : null}
        </div>
      )}
    </section>
  );
}

function SellView({ sell, freeLeft }: { sell: SolanaSellCheck; freeLeft: number | null }) {
  const facts = [
    { label: "SOL, USDC and USDT a seller can count on", value: formatUsd(sell.realMoneyUsd) },
    { label: "Liquidity as listings show it", value: formatCompactUsd(sell.shownLiquidityUsd) },
    ...(sell.sells24h === null ? [] : [{ label: "Sales into those pools in the last 24 hours", value: sell.sells24h.toLocaleString("en-US") }]),
    ...sell.exit.quotes.map((quote) => ({
      label: `Selling ${formatUsd(quote.saleUsd)}`,
      value: sell.realMoneyUsd === 0 ? `${formatUsd(0)} in counted pools` : `${formatUsd(quote.fetchesUsd)}${quote.lossPct >= 0.05 ? `, ${quote.lossPct.toFixed(1)}% lost` : ""}`,
    })),
    { label: "Largest sale losing 1% or less", value: formatUsd(sell.exit.within1PctUsd) },
  ];
  const pools = sell.pools.slice(0, POOLS_SHOWN);

  return (
    <div className="grid gap-10">
      <div className="border-b border-border">
        {sell.reasons.length > 0 ? (
          <ul aria-label="Reasons">
            {sell.reasons.map((reason) => (
              <li className="grid items-baseline gap-x-4 gap-y-1 border-t border-border py-4 sm:grid-cols-[5.5rem_minmax(0,1fr)]" key={reason.code}>
                <span className={cn("text-sm", severityStyle[reason.severity].text)}>{severityStyle[reason.severity].label}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{typeset(reason.message)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <dl>
          {facts.map((fact) => (
            <div className="line" key={fact.label}>
              <dt className="text-mutedForeground">{fact.label}</dt>
              <dd className="text-lg">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {pools.length > 0 ? (
        <div className="grid gap-3">
          <h3 className="text-lg">Its pools</h3>
          <ul aria-label="Pools" className="border-b border-border">
            {pools.map((pool) => (
              <li className="grid gap-1 border-t border-border py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6" key={pool.address}>
                <span className="min-w-0">
                  {pool.pair || "Unnamed pool"} <span className="text-mutedForeground">on {pool.dex}</span>
                  <span className="block text-sm text-mutedForeground">{poolStatus(pool)}</span>
                  {pool.remembered ? (
                    <span className="block text-sm text-mutedForeground">Missing from the lists just now, so read by its address</span>
                  ) : null}
                </span>
                <span className="text-sm tabular-nums sm:text-right">
                  {formatUsd(pool.realMoneyUsd)} real
                  <span className="block text-mutedForeground">{formatCompactUsd(pool.shownUsd)} listed</span>
                </span>
              </li>
            ))}
          </ul>
          {sell.pools.length > POOLS_SHOWN ? (
            <p className="text-sm text-mutedForeground">And {sell.pools.length - POOLS_SHOWN} more. The API returns every pool it read.</p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-2 text-sm text-mutedForeground">
        <p>
          {sell.attribution.startsWith("Pool data from CoinGecko") ? (
            <>
              Powered by{" "}
              <a className="link text-foreground" href="https://www.coingecko.com/en/api" rel="noreferrer" target="_blank">
                CoinGecko API
              </a>
              .
            </>
          ) : (
            "Pools from Meteora, Raydium, Orca and Solana."
          )}{" "}
          Pools read {checkedAt(sell.data.poolsAt)}. The issuer’s powers were read from the token’s mint on Solana, at slot{" "}
          {sell.data.solanaSlot.toLocaleString("en-US")}.
        </p>
        <p>
          An estimate from the SOL, USDC and USDT it can reach in pools a day old or more that traded in the last 24 hours. Real sales depend on the route.
          Symbols and pool names are chosen by whoever made the token. Not financial advice.{" "}
          <Link className="link text-foreground" href="/docs/sell-check">
            How it works
          </Link>
        </p>
        {freeLeft !== null ? (
          <p>
            {freeLeft === 0 ? "No free sell checks left today" : `${freeLeft} free sell check${freeLeft === 1 ? "" : "s"} left today`}, apart from your
            scans. They come back at midnight UTC.
          </p>
        ) : null}
      </div>
    </div>
  );
}
