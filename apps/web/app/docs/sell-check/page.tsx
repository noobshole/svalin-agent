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
          Caution means the sale would lose more than 5%, the issuer keeps a power that can stop or tax a sale, most
          of the sale depends on another token, a pool has been emptied while its listing still shows money, or listings show far more liquidity than the money
          that is really there.
        </li>
        <li>Allow means none of these was found.</li>
      </ul>
      <p>Reasons marked info are facts that never change the answer, such as the powers a listed issuer of tokenized stocks keeps.</p>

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
      <p>
        The check then compares each pool with Solana. It reads the pool’s own accounts there and counts the lower of the two numbers. On 13 December 2026
        the CHONKS pool still listed 319 SOL, and its account on Solana held 0.000001. The money had left.
      </p>
      <p>
        Many new tokens trade against another token, such as WBTC or a tokenised share, and not against SOL. The check then reads that other token’s own pools
        by the same rules, and counts what it would sell for. It follows one token and no further. A pool full of a worthless token still counts as nothing,
        whatever it lists.
      </p>
      <p>
        Where an exchange does not say when a pool opened, the check asks Solana whether the pool was in use a day ago. A few minutes past the full day it can
        still count as new. A token whose pools are all under a day old is blocked. The answer says what a sale would fetch from them now, and why that can change in a moment.
      </p>

      <h2 id="issuer">What the issuer can do</h2>
      <p>
        The token’s mint is read from Solana itself, at a slot the answer names. It shows whether the issuer can create more of the token, freeze a holder’s
        tokens, move tokens out of any account, pause every transfer, or run a program of its own on every transfer. A transfer fee is taken off every amount
        the check quotes. A fee or a transfer program that is set up but switched off still counts, because the issuer can switch it on.
      </p>
      <p>
        Tokenized stocks, funds, pre-IPO stocks and stablecoins are issued with these powers. On a token nobody stands behind, the same powers can trap a
        buyer. So the check asks who holds them. When CoinGecko lists the token under a known issuer, such as xStocks, Ondo or Paxos, and every power on its
        mint is held by that issuer’s own keys, the answer names the issuer and lists the powers as info. The verdict then rests on the market, and on
        anything that stops transfers now, such as a pause. A name proves nothing, and neither do keys alone, since anyone can hand their token’s powers to
        another’s keys. A token missing from CoinGecko’s list gets the usual rules.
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
        The pools come from the lists of Meteora, Raydium and Orca and from Solana itself, and every answer names its source. The known issuers come from the{" "}
        <a href="https://www.coingecko.com/en/api" rel="noreferrer" target="_blank">
          CoinGecko API
        </a>
        . If an exchange is down and the rest cannot carry the sale, the check says so and gives no verdict. Pools are read at most two minutes before the answer, and every answer carries the time they were read and the Solana slot its mint was read at.
      </p>

      <h2 id="limits">What it cannot see</h2>
      <ul>
        <li>
          It reads at most 30 of a token’s pools, treats concentrated pools as simple ones, and leaves out the pools’ own trading fees. Compared with
          live swap routes on 13 December 2026, when CoinGecko listed the pools, a $1,000 sale came within 5% of the route for all 36 trending tokens it counted money for, and within 2% for 32 of
          them. Larger sales can be further off.
        </li>
        <li>A token that can only be sold through two others counts as having no money.</li>
        <li>A few exchanges do not show where their pools keep the money, so those pools count by their listing alone.</li>
        <li>A pool’s trades in the last day show that someone could trade in it, not that every seller can.</li>
        <li>
          For pools read from Solana itself, such as PumpSwap’s, any activity in the last day counts as trading. Collecting a pool’s fees is activity too, so a
          pool can still count more than a day after its last trade.
        </li>
        <li>It does not know who holds the rest of the supply, or whether a large holder would sell first.</li>
        <li>It is facts about selling, not advice to buy or sell.</li>
      </ul>
    </DocPage>
  );
}
