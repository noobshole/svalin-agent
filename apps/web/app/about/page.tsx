import type { Metadata } from "next";
import Link from "next/link";

import { DocPage, Status } from "@/components/doc-page";
import { PaymentNetworks } from "@/components/payment-networks";

export const metadata: Metadata = {
  title: "About — Svalin",
  description: "Svalin rates wallets, tokens and payments on NEAR and Solana, for people and AI agents. It only reads public data and can never move funds.",
};

const PRODUCTS: { name: string; href?: string; body: string; status: "live" | "testnet" }[] = [
  { name: "Scan", href: "/scan", body: "Allow, caution or block for an address, and a grade for its money", status: "live" },
  { name: "Solana sell check", href: "/docs/sell-check", body: "What selling a Solana token would really fetch", status: "live" },
  { name: "Svalin Index", href: "/ratings", body: "NEAR tokens graded by the real money behind their price", status: "live" },
  { name: "Svalin Guard", href: "/guard", body: "A vault that decides what an AI agent may spend", status: "testnet" },
  { name: "Svalin Registry", body: "Token grades on NEAR, where a contract can check them", status: "testnet" },
];

export default function AboutPage() {
  return (
    <DocPage
      contents={[
        ["name", "The name"],
        ["status", "Where it stands"],
        ["trust", "How to check it"],
        ["contact", "Contact"],
      ]}
      lede="Svalin rates wallets, tokens and payments on NEAR and Solana. People and AI agents use it to check an address or a token before they send money."
      path="/about"
      title="About Svalin"
    >
      <h2 id="name">The name</h2>
      <p>In Norse myth, Svalinn is the shield that stands before the sun and keeps it from burning the earth. Svalin stands between an agent and a bad payment.</p>

      <h2 id="status">Where it stands</h2>
      <p>Svalin is early. Three parts are live, and two run on NEAR’s test network.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>What it does</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {PRODUCTS.map((product) => (
              <tr key={product.name}>
                <td className="whitespace-nowrap">{product.href ? <Link href={product.href}>{product.name}</Link> : product.name}</td>
                <td>{product.body}</td>
                <td className="whitespace-nowrap">
                  <Status className="!ml-0" kind={product.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PaymentNetworks className="mb-4" />
      <p>
        The <Link href="/roadmap">roadmap</Link> shows what comes next.
      </p>

      <h2 id="trust">How to check it</h2>
      <p>
        The code and the method are public, and every Index edition keeps its data, so anyone can recompute a grade. Svalin never asks for a key, an approval or a signature. The{" "}
        <Link href="/whitepaper">whitepaper</Link> describes the whole design.
      </p>

      <h2 id="contact">Contact</h2>
      <p>
        Questions, bugs and ideas are welcome on <a href="https://github.com/noobshole/svalin-agent/issues">GitHub</a>.
      </p>
    </DocPage>
  );
}
