import { CONCENTRATION_FLAG_PCT, type TokenGrade } from "@svalin-agent/shared";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { TokenIndex } from "@/components/token-index";
import { gradeTone } from "@/lib/grades";

export const metadata: Metadata = {
  title: "Svalin Index — NEAR tokens graded by the real money behind them",
  description: "NEAR tokens graded by how much a $1,000 sale would lose, given the real money in their pools. Every edition can be recomputed.",
};

/** What a $1,000 sale loses at each grade. */
const SALE_LOSS: [TokenGrade, string][] = [
  ["A", "under 0.1%"],
  ["B", "under 1%"],
  ["C", "under 5%"],
  ["D", "25% or less"],
  ["F", "more than 25%"],
];

const COLUMNS: { name: string; meaning: ReactNode }[] = [
  { name: "Market cap", meaning: "The quoted price times the total supply. A token with no backing can claim any number." },
  { name: "Real backing", meaning: "The money its pools hold in tokens Svalin trusts, such as NEAR and USDC. Selling the token can never take out more than that." },
  {
    name: "Top 10 own",
    meaning: `The share held by the ten largest wallets, leaving out pools, bridges and NEAR Intents. Amber from ${CONCENTRATION_FLAG_PCT}%.`,
  },
  {
    name: "Holders",
    meaning: (
      <>
        Counted by{" "}
        <a className="link" href="https://nearblocks.io" rel="noreferrer" target="_blank">
          NearBlocks
        </a>{" "}
        and{" "}
        <a className="link" href="https://fastnear.com" rel="noreferrer" target="_blank">
          FastNEAR
        </a>
        . A + means at least that many.
      </>
    ),
  },
  { name: "$10K sale fetches", meaning: "What selling $10,000 of it would bring in now." },
  { name: "Test token", meaning: "Its own on-chain name says it is a test." },
];

export default function RatingsPage() {
  return (
    <main className="page main">
      <TokenIndex>
        <h1 className="display">
          <span className="dim">NEAR tokens,</span> graded by the money behind them.
        </h1>
        <p className="lede">A grade says how much a $1,000 sale of the token would lose, given the real money in its trading pools.</p>
      </TokenIndex>

      <section className="grid4 mt-16 items-start !gap-y-16 lg:mt-24">
        <div className="grid content-start gap-5 lg:col-span-2">
          <h2 className="title">What each grade means</h2>
          <dl className="border-b border-border">
            {SALE_LOSS.map(([grade, loss]) => (
              <div className="line" key={grade}>
                <dt className={`text-lg ${gradeTone[grade]}`}>{grade}</dt>
                <dd>A $1,000 sale loses {loss}</dd>
              </div>
            ))}
          </dl>
          <p className="max-w-[34em] text-mutedForeground">
            New money counts only after it has stayed for 24 hours, so a pool added this morning cannot lift a grade today. A grade says nothing about whether the
            project is good. The{" "}
            <Link className="link text-foreground" href="/docs/svalin-index">
              docs
            </Link>{" "}
            have the whole method.
          </p>
        </div>
        <div className="grid content-start gap-5 lg:col-span-2">
          <h2 className="title">What the columns mean</h2>
          <dl className="border-b border-border">
            {COLUMNS.map((column) => (
              <div className="grid gap-x-6 gap-y-0.5 border-t border-border py-3 sm:grid-cols-[10rem_minmax(0,1fr)]" key={column.name}>
                <dt>{column.name}</dt>
                <dd className="text-mutedForeground">{column.meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </main>
  );
}
