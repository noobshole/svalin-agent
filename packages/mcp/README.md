# svalin-mcp

MCP server for [Svalin](https://github.com/noobshole/svalin-agent). The shield before the send.
Svalin checks the payee, the token and the wallet before an AI agent pays, on NEAR and Solana.
Works in Claude Desktop, Claude Code, Cursor and any MCP client.

The free scan works with no setup. Paid tools are billed per call in USDC over
[x402](https://x402.org), from a Solana or NEAR wallet **you** control, with a hard
per-call limit and a session budget. Svalin never holds your funds and can never move them.

## Tools

| Tool | Default cost | What it returns |
| --- | --- | --- |
| `svalin_risk_scan` | free, 10 a day (shared by the free tools) | Risk score 0-100, grade A-F, exposure metrics, findings (what each one means may be locked; the paid report has it) |
| `svalin_risk_report` | $0.002 | Same report, no rate limit |
| `svalin_portfolio` | $0.002 | Priced holdings with allocation and risk category per token |
| `svalin_brief` | $0.02 | Headline, summary and what the top 3 findings mean, plus the full report |
| `svalin_check_recipient` | $0.002 | Before paying someone: allow, caution or block, with reasons (address poisoning, brand-new wallets, tokens, programs and trading pools) |
| `svalin_check_recipient_free` | free, 10 a day (shared) | The same check as a free trial, without the payer's history, so it cannot spot a look-alike of an address you paid |
| `svalin_token_exit` | $0.002 | A NEAR token's grade and exit prices: what selling $1K, $10K, $100K or your own amount would actually fetch |
| `svalin_token_exit_free` | free, 10 a day (shared) | The same at $1K, $10K and $100K as a free trial |
| `svalin_token_proof` | $0.002 | A NEAR token's liquidity grade with a Merkle proof against the newest edition sealed on NEAR, ready for a Svalin Guard vault or the registry's `verify` |
| `svalin_token_proof_free` | free, 10 a day (shared) | The same as a free trial |
| `svalin_sell_check` | free, 30 a day (its own) | Before buying, accepting or selling a Solana token: what selling it would really fetch, whether its issuer can stop the sale, and whether it imitates a known token. Allow, caution or block for $1,000 or your own amount |
| `svalin_check_x402_payment` | free, or one check ($0.002) with a wallet | Before paying **any** x402 service: allow, caution or block (see [Payment guard](#payment-guard)) |
| `svalin_spend_status` | free | Paying wallet, amount spent, budget remaining, payee memory file |

Prices are set by the API you point at. The MCP refuses any payment above `SVALIN_MAX_PRICE_USD`.
With `SVALIN_API_KEY` set, the paid tools use the key's calls instead, and `svalin_spend_status`
shows how many are left.

## Install

You need Node.js 22.23.4+, 24.22.1+ or 26.12.1+. svalin-mcp refuses to start on older Node.js
releases: they have a flaw (CVE-2026-111497) a malicious paid service could use to run code on
your computer, where the wallet key is. `node --version` shows yours. Each release pins every
dependency to the exact version its tests ran on, so a dependency published later never reaches you
through `npx`.

Claude Code:

```bash
claude mcp add svalin -- npx -y svalin-mcp
```

On Windows (not WSL), use `claude mcp add svalin -- cmd /c npx -y svalin-mcp`.

Claude Desktop (`claude_desktop_config.json`) or Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "svalin": {
      "command": "npx",
      "args": ["-y", "svalin-mcp"]
    }
  }
}
```

That is all the free tools need. Restart the client and ask it:

> Check intent5.near with Svalin before I pay it.

The answer is block, because the name imitates the real `intents.near`.

To use the paid tools, add a wallet key (or a pass key) and your limits under `"env"`:

```json
"env": {
  "SVALIN_SOLANA_PRIVATE_KEY": "…",
  "SVALIN_MAX_PRICE_USD": "0.05",
  "SVALIN_BUDGET_USD": "1"
}
```

In Claude Code, add each one as `-e NAME=value` before the `--`.

### From source

With pnpm:

```bash
git clone https://github.com/noobshole/svalin-agent
cd svalin-agent
pnpm install
pnpm build
```

Then, in the configuration above, replace `"command": "npx"` and its `"args"` with
`"command": "node"` and `"args": ["/full/path/to/svalin-agent/packages/mcp/dist/index.js"]`.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `SVALIN_API_URL` | Svalin's API | Only to use another Svalin API, such as your own |
| `SVALIN_SOLANA_PRIVATE_KEY` | unset | Base58 secret key (Phantom/Solflare export format). Pays in Solana USDC |
| `SVALIN_SOLANA_RPC_URL` | public RPC | Optional RPC for building Solana payments |
| `SVALIN_NEAR_ACCOUNT_ID` | unset | NEAR account that pays, e.g. `my-agent.near`. Set with the key below |
| `SVALIN_NEAR_PRIVATE_KEY` | unset | `ed25519:…` full-access key of that account (`secp256k1` keys are refused). Pays in NEAR USDC; no NEAR is needed for gas |
| `SVALIN_NEAR_RPC_URL` | public RPC | Optional RPC for building NEAR payments |
| `SVALIN_PREFERRED_NETWORK` | `solana` | `solana` or `near` when both wallets are set |
| `SVALIN_API_KEY` | unset | A pass key: Svalin Pro (`svp_…`) or Svalin Business (`svk_…`). Paid tools use its calls instead of paying each one, with no wallet needed; it is sent to the Svalin API only |
| `SVALIN_MAX_PRICE_USD` | `0.05` | Hard per-call cap |
| `SVALIN_BUDGET_USD` | `1` | Hard cap per MCP session (resets when the client restarts) |
| `SVALIN_PAYEE_MEMORY` | `~/.svalin/payees.json` | Where the payment guard remembers each service's payee and price |

**Use a dedicated hot wallet** holding only a few dollars of USDC. Never put a main wallet key
in an MCP config. With no key set, only the free scan works.

## How payment works

1. The tool calls the Svalin API.
2. The API answers `402 Payment Required` with the price in USDC on Solana and NEAR.
3. svalin-mcp checks the price against your limits, signs a USDC transfer for exactly that amount
   (on NEAR, a delegated `ft_transfer` whose gas the facilitator pays), and retries.
4. A facilitator settles the transfer on-chain and the API returns the data. You are not charged
   if the API returns an error.

svalin-mcp also refuses to pay Svalin itself if Svalin's payee address ever differs from the one it
saw first, the same rule the payment guard applies to every service.

## Payment guard

x402 trusts the server: whoever answers `402` names the price, the token and the address to pay.
A hostile or hijacked service can raise its price, ask for a different token, or name a new
address. `svalin_check_x402_payment` asks the URL for its price **without paying** and answers
allow, caution or block.

It works with any wallet the agent pays from and needs no wallet of its own. The payee check then
uses the 10 free calls a day. With a pass key set, give the paying wallet's Solana or NEAR address
as `payer` to also catch look-alikes of addresses it paid. The wallet does not wait for the answer,
so tell the agent to ask before it pays.

| Rule | Verdict |
| --- | --- |
| The payee differs from the one this service named the first time | block |
| The price is 10 times the first price or more (twice or more: caution) | block |
| The token asked for is not USDC on that network | block |
| Above your `maxUsd`, or twice your `expectedUsd` or more (just above it: caution) | block |
| The payment is for a different site than the one called, or the URL redirects | caution |
| The same payment (site, payee, amount) was checked in the last 15 minutes: "payment failed, pay again" is a common trick | caution |
| Svalin's payee check on Solana and NEAR mainnet: token or program addresses, brand-new wallets, look-alikes of addresses you paid | its verdict |

The first payee and price of each service are remembered in `SVALIN_PAYEE_MEMORY`. They are never
overwritten, so neither a later request nor an agent can move them. If a service really changed its
address, its owner confirms it and you delete that service's entry. The guard only reads; the
wallet that pays decides.
