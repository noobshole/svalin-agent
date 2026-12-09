import type { Metadata } from "next";
import Link from "next/link";

import { Curl } from "@/components/curl";
import { DocPage } from "@/components/doc-page";

export const metadata: Metadata = {
  title: "Quick start — Svalin docs",
  description: "Give your AI agent Svalin in one line, then watch it block a look-alike address. Free, with no account or key.",
};

const CLAUDE_CODE = "claude mcp add svalin -- npx -y svalin-mcp";

const CONFIG = `{
  "mcpServers": {
    "svalin": {
      "command": "npx",
      "args": ["-y", "svalin-mcp"]
    }
  }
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

export default function QuickStartPage() {
  return (
    <DocPage
      contents={[
        ["add", "Add Svalin to your agent"],
        ["check", "Check an address"],
        ["scan", "Scan a wallet"],
        ["terminal", "From a terminal"],
        ["next", "Next steps"],
      ]}
      lede="Give your agent Svalin in one line, then watch it refuse a look-alike address. The free tools need no account, key or payment."
      path="/docs/quick-start"
      title="Quick start"
    >
      <h2 id="add">Add Svalin to your agent</h2>
      <p>
        You need Node.js 22.23.4, 24.22.1 or 26.12.1, or newer. Svalin’s MCP server refuses older releases, which have a flaw a paid service could use to run code
        on your computer. <code>node --version</code> shows yours. In Claude Code, adding Svalin is one line.
      </p>
      <pre>
        <code>{CLAUDE_CODE}</code>
      </pre>
      <p>
        On Windows, Claude Code needs <code>cmd /c</code> before <code>npx</code>. In Claude Desktop or Cursor, add this to the MCP settings file and restart the app.
      </p>
      <pre>
        <code>{CONFIG}</code>
      </pre>

      <h2 id="check">Check an address</h2>
      <p>Ask your agent to check a name before you pay it.</p>
      <pre>
        <code>Check intent5.near with Svalin before I pay it.</code>
      </pre>
      <p>
        It calls <code>svalin_check_recipient_free</code>. The name is made to look like the real intents.near, so the answer is block. This answer is trimmed.
      </p>
      <pre>
        <code>{CHECK_ANSWER}</code>
      </pre>
      <p>
        The paid check also reads the payer’s history, so it catches a look-alike of an address you paid before. <Link href="/docs/check">Payee check</Link> lists
        every reason.
      </p>

      <h2 id="scan">Scan a wallet</h2>
      <p>
        Ask it to scan <code>root.near</code>, or any Solana address or NEAR account. This answer is trimmed.
      </p>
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

      <h2 id="terminal">From a terminal</h2>
      <p>The same free checks are plain HTTP, with nothing to install.</p>
      <pre>
        <Curl path="/v1/demo/check/intent5.near" />
      </pre>
      <pre>
        <Curl path="/v1/demo/risk/root.near" />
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
          For the paid tools and the spend limits, see <Link href="/docs/mcp">MCP server</Link>.
        </li>
      </ul>
    </DocPage>
  );
}
