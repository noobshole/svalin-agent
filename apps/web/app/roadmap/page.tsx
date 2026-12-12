import type { Metadata } from "next";
import Link from "next/link";

import { DocPage } from "@/components/doc-page";
import { PaymentNetworks } from "@/components/payment-networks";

export const metadata: Metadata = {
  title: "Roadmap — Svalin",
  description: "What Svalin does today, and what comes next, with target dates.",
};

const PHASES: { id: string; name: string; items: { title: string; body: string }[] }[] = [
  {
    id: "next",
    name: "By the end of 2026",
    items: [
      { title: "svalin-mcp on npm", body: "One line adds the MCP server to Claude, Cursor or any MCP client, with nothing to build first." },
    ],
  },
  {
    id: "2027",
    name: "Early 2027",
    items: [
      { title: "Real USDC", body: "Payments and passes move to real USDC on Solana first, then on NEAR." },
      { title: "Registry on mainnet", body: "Token grades sealed on NEAR, so any contract can check them." },
      { title: "Guard on mainnet", body: "Vaults that hold real money, on NEAR and Solana." },
      { title: "Early warnings", body: "The Index flags tokens whose real money is leaving their pools, before the price moves." },
      { title: "Who can move this money", body: "Reports show which keys could move a wallet’s funds, and warn when a new one appears." },
      { title: "Stress test", body: "What a wallet would still sell for if prices fell and pools thinned." },
      { title: "Solana Index", body: "Solana tokens graded the same way, in editions anyone can recompute." },
      { title: "Pro by card", body: "Svalin Pro paid by card as well as in USDC." },
      { title: "Grades in Solana smart wallets", body: "A minimum grade as a rule inside wallets people already use." },
      { title: "Track record", body: "Regular tables of how grades held up over weeks and months." },
    ],
  },
  {
    id: "later",
    name: "Later",
    items: [{ title: "Agent ratings", body: "Grades for AI agents and the paid services they use. This is still research." }],
  },
];

export default function RoadmapPage() {
  return (
    <DocPage
      contents={[["live", "Live now"], ...PHASES.map((phase): [string, string] => [phase.id, phase.name])]}
      lede="Dates are targets, and the order can change as we learn from the people using Svalin."
      path="/roadmap"
      title="Roadmap"
    >
      <h2 id="live">Live now</h2>
      <ul>
        <li>
          The <Link href="/scan">scan</Link>, and the <Link href="/ratings">Svalin Index</Link> with exit prices
        </li>
        <li>
          The <Link href="/docs/sell-check">Solana sell check</Link>, which says what selling a token would really fetch
        </li>
        <li>
          The <Link href="/docs/routes">API</Link> paid per call, and the <Link href="/docs/mcp">MCP server</Link> with its payment guard
        </li>
        <li>
          The <Link href="/pricing">Pro and Business passes</Link>
        </li>
        <li>
          On NEAR’s test network, <Link href="/guard">Svalin Guard</Link> and the Svalin Registry
        </li>
      </ul>
      <PaymentNetworks className="mb-4" />

      {PHASES.map((phase) => (
        <section key={phase.id}>
          <h2 id={phase.id}>{phase.name}</h2>
          <dl className="border-b border-border">
            {phase.items.map((item) => (
              <div className="grid gap-x-6 gap-y-0.5 border-t border-border py-3.5 sm:grid-cols-[15rem_minmax(0,1fr)]" key={item.title}>
                <dt>{item.title}</dt>
                <dd className="text-mutedForeground">{item.body}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="mt-8">The rating service stays read-only the whole way, and each Guard vault belongs to its owner.</p>
    </DocPage>
  );
}
