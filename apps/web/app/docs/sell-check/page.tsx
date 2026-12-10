import type { Metadata } from "next";
import Link from "next/link";

import { DocPage } from "@/components/doc-page";

export const metadata: Metadata = {
  title: "Solana sell check — Svalin docs",
  description:
    "What selling a Solana token would really fetch, counted from the SOL, USDC and USDT in its pools, and whether its issuer can stop the sale. Free.",
};

export default function SellCheckDocsPage() {
  return (
    <DocPage
      contents={[
        ["answers", "The three answers"],
        ["money", "Real money and listed liquidity"],
        ["issuer", "What the issuer can do"],
        ["lookalikes", "Tokens dressed as others"],
        ["try", "Try it"],
        ["limits", "What it cannot see"],
      ]}
      lede="Before you buy, accept or sell a Solana token, the sell check says what selling it would really fetch and whether anyone can stop the sale."
      path="/docs/sell-check"
      title="Solana sell check"
    >
      <h2 id="answers">The three answers</h2>
      <p>The check judges one sale, $1,000 unless you give your own size, and answers allow, caution or block with reasons.</p>
      <ul>
        <li>
          Block means the sale would keep less than half its value, no tested pool holds money for it, the issuer has paused or forbidden transfers, or the
          token spells a well-known token’s symbol with look-alike letters.
        </li>
        <li>
          Caution means the sale would lose more than 5%, the issuer keeps a power that can stop or tax a sale, nobody sold the token in the last day, or
          listings show far more liquidity than the money that is really there.
        </li>
        <li>Allow means none of these was found.</li>
      </ul>

      <h2 id="money">Real money and listed liquidity</h2>
      <p>
        A pool’s listed liquidity adds up both of its sides, and prices the token’s own side at the token’s own price. A pool can hold billions of a token
        against $5 and still list billions. The check counts only the SOL, USDC and USDT a seller could take out, recognised by their addresses on Solana and
        never by their names.
      </p>
      <p>
        A pool counts when it is at least a day old and someone traded in it in the last 24 hours. Money in a fresh pool is the cheapest kind to fake, and
        money nobody can reach is no help to a seller. The counted money is treated as one pool, by the same formula as{" "}
        <Link href="/docs/svalin-index">exit prices</Link> on NEAR, so a sale of <em>s</em> against money <em>B</em> fetches <em>s·B/(B+s)</em>.
      </p>

      <h2 id="issuer">What the issuer can do</h2>
      <p>
        The token’s mint is read from Solana itself, at a slot the answer names. It shows whether the issuer can create more of the token, freeze a holder’s
        tokens, move tokens out of any account, pause every transfer, or run a program of its own on every transfer. A transfer fee is taken off every amount
        the check quotes. A fee or a transfer program that is set up but switched off still counts, because the issuer can switch it on.
      </p>

      <h2 id="lookalikes">Tokens dressed as others</h2>
      <p>
        Anyone can name a Solana token anything. On 9 December 2026 a token spelled USDT in Armenian, Cyrillic and Cherokee letters. Its pools listed $12.45
        billion of liquidity and held $6.30. The check reads letters from other scripts the way a person does, and when a symbol then matches a well-known
        token with a different address, it says so and names the real one.
      </p>

      <h2 id="try">Try it</h2>
      <p>
        Paste a Solana token’s address on the <Link href="/scan">Scan page</Link>, or call <code>GET /v1/demo/sell/{"{mint}"}</code>. Add{" "}
        <code>?amountUsd=</code> to judge your own sale size. Agents can use the <code>svalin_sell_check</code> tool in the{" "}
        <Link href="/docs/mcp">MCP server</Link>. It is free, 30 checks a day per visitor, apart from the other free calls.
      </p>
      <p>
        Pool data comes from{" "}
        <a href="https://www.coingecko.com/en/api" rel="noreferrer" target="_blank">
          CoinGecko
        </a>
        ’s onchain API, read at most a minute before the answer. Every answer carries the time its pools were read and the Solana slot its mint was read at.
      </p>

      <h2 id="limits">What it cannot see</h2>
      <ul>
        <li>
          It reads the 20 busiest pools listed for a token and treats concentrated pools as simple ones. Both make it cautious. Checked against live swap routes,
          it put the loss higher than the routes did for every sale tried, close for thin tokens and well above for deep ones.
        </li>
        <li>A pool’s trades in the last day show that someone could trade in it, not that every seller can.</li>
        <li>It does not know who holds the rest of the supply, or whether a large holder would sell first.</li>
        <li>It is facts about selling, not advice to buy or sell.</li>
      </ul>
    </DocPage>
  );
}
