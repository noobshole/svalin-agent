import type { Metadata } from "next";
import Link from "next/link";

import { Curl } from "@/components/curl";
import { DocPage } from "@/components/doc-page";

export const metadata: Metadata = {
  title: "Quick start — Svalin docs",
  description: "Get your first answers from the Svalin API for free, with no account or key.",
};

const RISK_ANSWER = `{
  "wallet": "root.near",
  "chain": "near",
  "score": 58,
  "grade": "C",
  "level": "elevated",
  "findings": [
    {
      "severity": "high",
      "title": "74.7% is in long-tail tokens",
      "action": "If these tokens became worthless, the wallet would lose 74.7% of its value. Each one's Svalin Index grade shows how much a $1,000 sale of it would lose."
    }
  ],
  "methodologyVersion": "2026-11.1"
}`;

const CHECK_ANSWER = `{
  "recipient": "intent5.near",
  "verdict": "block",
  "reasons": [
    {
      "code": "imitates-known",
      "severity": "block",
      "message": "This account name imitates intents.near, a well-known NEAR account: it differs only by characters that look alike, such as 0 and o, 1 and l, or a dash. If you mean intents.near, use that name exactly."
    }
  ]
}`;

export default function QuickStartPage() {
  return (
    <DocPage
      contents={[
        ["scan", "Scan a wallet"],
        ["read", "Read the answer"],
        ["check", "Check an address"],
        ["next", "Next steps"],
      ]}
      lede="The free routes need no account, no key and no payment, so you can try Svalin from a terminal right now."
      path="/docs/quick-start"
      title="Quick start"
    >
      <h2 id="scan">Scan a wallet</h2>
      <p>
        Routes that take an address accept a Solana address or a NEAR account ID such as <code>alice.near</code>.
      </p>
      <pre>
        <Curl path="/v1/demo/risk/root.near" />
      </pre>

      <h2 id="read">Read the answer</h2>
      <p>The answer is JSON. This one is trimmed:</p>
      <pre>
        <code>{RISK_ANSWER}</code>
      </pre>
      <ul>
        <li>
          <code>score</code> runs from 0, the safest, to 100.
        </li>
        <li>
          <code>grade</code> turns the score into a letter from A to F.
        </li>
        <li>
          <code>findings</code> says what is wrong and what it means for this wallet, most severe first.
        </li>
        <li>
          <code>methodologyVersion</code> names the exact rules that produced the answer.
        </li>
      </ul>
      <p>
        <Link href="/docs/wallet-scan">Risk report</Link> explains how the score is built.
      </p>

      <h2 id="check">Check an address</h2>
      <p>Before paying someone, check the address. The answer is allow, caution or block, with the reasons:</p>
      <pre>
        <Curl path="/v1/demo/check/intent5.near" />
      </pre>
      <p>This name is made to look like the real intents.near, so the check says block. This answer is trimmed too:</p>
      <pre>
        <code>{CHECK_ANSWER}</code>
      </pre>

      <h2 id="next">Next steps</h2>
      <ul>
        <li>
          You get 10 free calls a day. For more, see <Link href="/docs/plans">Plans and limits</Link>.
        </li>
        <li>
          To pay per call with no account, see <Link href="/docs/paying">Paying per call</Link>.
        </li>
        <li>
          To give these checks to an AI agent, see <Link href="/docs/mcp">MCP server</Link>.
        </li>
      </ul>
    </DocPage>
  );
}
