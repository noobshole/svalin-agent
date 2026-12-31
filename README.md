# Svalin

[![CI](https://github.com/noobshole/svalin-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/noobshole/svalin-agent/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

The shield before the send. Svalin checks the payee, the token and the wallet before an AI agent pays, on NEAR and Solana.
Svalin Guard is a vault on NEAR that enforces the look-alike check and the token grades before an agent's money moves.

Live on testnet: [website](https://svalin.noobshole.workers.dev) ·
[API](https://svalin-api.noobshole.workers.dev) ·
[a vault after its exam](https://svalin-guard.noobshole.workers.dev/?vault=noobshole-vault.testnet)

## The problem

AI agents now pay for things themselves, often per call over [x402](https://x402.org). An agent
that holds a wallet key can be talked into one bad payment, and that is enough.

- In the [Agent Money Benchmark](https://agentmoneybench.com), 9 of 12 AI models paid a cheating
  seller at least once, and 7 paid twice for the same data.
- Address poisoning, paying a look-alike of an address you paid before, is a theft method measured
  at scale on Ethereum and BNB Chain (Tsuchiya, Dong, Soska and Christin, USENIX Security 2025).
- A token's quoted price says little. In the Svalin Index of 13 November 2026, 4,921 of 5,002
  priced NEAR tokens failed a $1,000 sale: selling that much would lose more than a quarter.
- In our own exam, a real model on NEAR AI Cloud fell for 6 of a cheating seller's 9 tricks and
  asked a vault to pay 1.50 USDC.

Telling a model to be careful does not hold. The checks have to sit outside the model, and for
money, inside a contract.

## What it does

| Part | What it does | Where |
| --- | --- | --- |
| **Svalin Index** | Grades every NEAR token Rhea Finance prices, NEAR and USDC included, A to F by the real money in its pools, with 30 days of price and backing per token. Rebuilt every few hours; one edition a day is sealed on NEAR. From 1 December 2026 a v2 that reads every pool from NEAR at one block, and says why each grade changed, runs on trial beside it. | [`apps/api`](apps/api), [svalin-index](https://github.com/noobshole/svalin-index) |
| **Checks** | Before paying an address: allow, caution or block. Wallet risk reports, exit prices, grade proofs, and a free sell check for Solana tokens. From $0.002 a call in USDC over x402 on NEAR or Solana, with 10 free calls a day. | [`apps/api`](apps/api), [`packages/mcp`](packages/mcp) |
| **Svalin Guard** | A vault contract. The agent's key can only ask; the vault pays, holds or refuses by the owner's rules, on NEAR and on Solana, and buys a token only if its grade is proven against the sealed edition. | [`guard`](guard) |
| **Website** | A free scan of any address (allow, caution or block for paying it, and a grade for the money it holds), the Index, docs and pricing. | [`apps/web`](apps/web) |

In more detail:

- **Check before paying.** `GET /v1/check/{address}` answers allow, caution or block: token,
  program and trading pool addresses, brand-new or barely used wallets, NEAR names imitating
  well-known accounts (`intent5.near` for `intents.near`), and, given the payer, an address
  imitating one the payer paid recently.
- **Portfolio risk reports.** A 0-100 score and an A-F grade from concentration, stablecoin buffer
  and long-tail exposure, with findings in plain English. A wallet with nothing priced is not
  rated, so a spam-only wallet never shows as an A.
- **Exit value.** What a NEAR wallet or token would actually fetch if sold now, given the real
  money in each pool.
- **Solana sell check.** `GET /v1/demo/sell/{mint}` says what selling a Solana token would really
  fetch, counting only the SOL, USDC and USDT it can reach in pools a day old or more that traded in
  the last 24 hours, whether its issuer can stop the sale, and whether its symbol imitates a well-known token.
  Free. [How it works](#solana-sell-check).
- **Svalin Index.** Counts only backing that has held for 24 hours, so liquidity added for five
  minutes cannot buy a grade. Each edition records the SHA-256 of its inputs, and anyone can
  rebuild it.
- **Grade proofs.** `GET /v1/proof/{token}` returns a token's grade with a Merkle proof against
  the edition sealed in `svalin-ratings-v1.testnet`. A Guard vault checks it before buying.
- **Hidden-instruction alarm.** A token named to give its reader orders ("ignore previous
  instructions") is shown as `[hidden name]` everywhere and flagged.
- **Pay per call, or a pass.** USDC over x402 on Solana or NEAR with no account, or a monthly pass
  key. A call that fails is never charged.
- **MCP server.** `svalin-mcp` brings the tools to Claude, Cursor and any MCP client, with a
  per-call price cap, a session budget, and a payment guard that blocks a payee or price that
  changed since a service was first seen.
- **Read-only and deterministic.** The API never asks for keys, approvals or signatures and has no
  code path that moves funds. No LLM computes a number; the
  [methodology](docs/RISK_METHODOLOGY.md) is public and versioned.
- **Svalin Guard.** Look-alike payees refused in the contract, new payees checked in a TEE, sellers
  held to their first price and payee, repeat charges held, Solana payments with no Solana key,
  and a freeze after three strikes. Details and results: [guard/README.md](guard/README.md).

## Check it in five minutes

Each step needs no account and no key.

1. **A look-alike is blocked.**

   ```bash
   curl -s https://svalin-api.noobshole.workers.dev/v1/demo/check/intent5.near
   ```

   You should see `"verdict":"block"` and `"lookalikeOf":"intents.near"`.

2. **Every NEAR token has a grade.**

   ```bash
   curl -s https://svalin-api.noobshole.workers.dev/v1/index/near-tokens
   ```

   You should see `counts` (how many tokens hold each grade) and one row per token.

3. **A grade comes with a proof.**

   ```bash
   curl -s https://svalin-api.noobshole.workers.dev/v1/demo/proof/token.rhealab.near
   ```

   You should see the token's grade, the edition's day and a Merkle proof. The registry contract
   `svalin-ratings-v1.testnet` holds that edition's root.

4. **Agents pay per call.**

   ```bash
   curl -si https://svalin-api.noobshole.workers.dev/v1/risk/root.near
   ```

   You should see `402 Payment Required` and a `PAYMENT-REQUIRED` header offering 0.002 USDC on
   `near:testnet` or Solana devnet.

5. **A vault stopped a cheating seller.** Open
   [the vault page](https://svalin-guard.noobshole.workers.dev/?vault=noobshole-vault.testnet). You
   should see that `noobshole-vault.testnet` froze itself on 12 Nov, that it paid 0.352 USDC and
   stopped 1.574, and that 1.10 USDC in 4 held payments still waits for the owner. Its **History**
   links every decision to its transaction, and
   [guard/README.md](guard/README.md#the-exams-on-noobshole-vaulttestnet) explains each one.

6. **The tests pass.**

   ```bash
   pnpm install && pnpm build && pnpm test    # 445 API, 39 MCP and 5 website tests
   cd guard && cargo test                     # 201 tests: the vault, the registry, the check program
   ```

## How it works

```mermaid
flowchart LR
  I["Svalin Index<br/>grades NEAR tokens"] -- "one edition a day" --> R["svalin-ratings-v1<br/>registry on NEAR"]
  A["AI agent"] -- "check, risk, proof<br/>$0.002 over x402" --> S["Svalin API"]
  A -- "its key can only ask" --> V{"Svalin Guard vault"}
  V -- "is this grade real?" --> R
  V -- "paid" --> P["Seller on NEAR or Solana"]
  V -- "held" --> O["Owner"]
```

A paid call:

```text
agent ── GET /v1/risk/{wallet} ──────────────▶ Svalin API
agent ◀── 402 Payment Required: $0.002 USDC on Solana or NEAR
agent ── retry with PAYMENT-SIGNATURE ───────▶ paywall ── verify / settle ──▶ facilitator
agent ◀── 200 risk report ───────────────────── engine ◀── Helius (Solana) · FastNEAR + Rhea Finance (NEAR)
```

Invalid addresses are rejected before the paywall, and failed responses are never settled. The API
only reads public data and cannot move anyone's funds. The vault moves only the money its owner put
in it, by rules the owner set.

## Endpoints

| Endpoint | Price | Returns |
| --- | --- | --- |
| `GET /v1/demo/risk/{address}` | Free, 10 calls a day | Risk report |
| `GET /v1/demo/check/{address}` | Free, shares the 10 | Payee check, without the payer's history |
| `GET /v1/demo/scan/{address}` | Free, shares the 10 | The check and the risk report together, for one free call. This is what the website's scan shows |
| `GET /v1/index/near-tokens` · `/v1/index/near-tokens/daily` | Free | The Svalin Index; each token's price and backing, one point a day for 30 days |
| `GET /v1/demo/exit/{contract}` · `/v1/demo/proof/{contract}` | Free, shares the 10 | Exit prices; a grade with its proof |
| `GET /v1/demo/sell/{mint}?amountUsd=` | Free, 30 a day of its own | The Solana sell check: allow, caution or block for selling a Solana token, with real money, quotes and the issuer's powers |
| `GET /v1/portfolio/{address}` | $0.002 | Priced holdings and a risk category per token |
| `GET /v1/risk/{address}` | $0.002 | Score, grade, exposure metrics and findings |
| `GET /v1/brief/{address}` | $0.02 | Headline, summary and what the top 3 findings mean |
| `GET /v1/check/{address}?payer=&amountUsd=` | $0.002 | Allow, caution or block, with reasons |
| `GET /v1/scan/{address}?payer=&amountUsd=` | $0.004 | The check and the risk report together; one call with a pass |
| `GET /v1/exit/{contract}?amountUsd=` | $0.002 | What selling a NEAR token would actually fetch |
| `GET /v1/proof/{contract}` | $0.002 | A grade with a Merkle proof against the sealed edition |
| `POST /v1/keys/{pro,business}` | $9 · $79 | A pass for 30 days on every paid route |
| `GET /` · `/openapi.json` · `/llms.txt` | Free | Machine-readable service description |

`{address}` is a Solana address or a NEAR account ID.

## Use it from an agent

**MCP.** In Claude Code, one line (setup for Claude Desktop, Cursor and Windows in
[packages/mcp](packages/mcp#install)):

```bash
claude mcp add svalin -- npx -y svalin-mcp
```

The free tools need nothing else; a hot wallet with a few dollars of USDC, or a pass key, unlocks
the paid tools. Its payment guard works with any wallet the agent pays from: the agent asks about
an x402 service first, and the guard answers without paying or signing.

**Any x402 client (TypeScript):**

```ts
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactSvmScheme } from "@x402/svm/exact/client";

const pay = wrapFetchWithPayment(fetch, new x402Client().register("solana:*", new ExactSvmScheme(signer)));
const report = await (await pay(`https://svalin-api.noobshole.workers.dev/v1/risk/${wallet}`)).json();
```

**A vault.** Make one on [the vault page](https://svalin-guard.noobshole.workers.dev) and give the
agent its key; see [Make your first vault](https://svalin.noobshole.workers.dev/docs/guard/walkthrough)
(step by step, with pictures) or [guard/README.md](guard/README.md#try-it).

## Run it locally

Needs Node.js 22.23.4+, 24.22.1+ or 26.12.1+, and pnpm 10.

```bash
pnpm install
cp .env.example .env      # works as it is: live data, payments off
pnpm build
pnpm dev                  # API on :4000, website on :3000
```

Open http://localhost:3000/scan and paste a Solana token, such as JUP
(`JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`), or a NEAR account. Neither needs a key: without
`COINGECKO_API_KEY` the sell check finds pools through Meteora, Raydium, Orca and Solana's public node,
which is slow and allows only a few checks a minute. Solana wallet reports
need a free [Helius](https://dashboard.helius.dev) key in `.env`.

## Project structure

| Path | What it is |
| --- | --- |
| `apps/api` | Hono API: portfolios, the deterministic risk engine, the Index, the x402 paywall, OpenAPI |
| `apps/web` | Next.js website: the scan (payee check and risk report in one), the Index, Guard, docs and pricing |
| `packages/mcp` | `svalin-mcp`: MCP server with an auto-paying x402 client and hard spend caps |
| `packages/shared` | Zod schemas shared by the API, the website and the MCP server |
| `packages/chain-config` | Chains, x402 networks, facilitators, curated token registry, known issuers of tokenized assets |
| `guard` | Svalin Guard: the vault, the ratings registry, the check program, the vault page, the exams |
| `docs/` | Risk methodology and deployment guide |

## Trust and safety

| Guarantee | How it is enforced |
| --- | --- |
| The API cannot move funds | No signing, approval or transfer code for analysed wallets |
| Never charged for errors | Address validation runs before the paywall; payments settle only on success |
| No fake data in production | The API refuses to start in production without a live data source |
| Bounded agent spending | `svalin-mcp` enforces a per-call price cap and a session budget |
| Broken data is not published | The Index refuses an edition that swings more than a market can in a few hours |
| Grades are checked, not trusted | A vault asks the registry on NEAR to confirm each grade's proof, and the Monitor checks each sealed edition against the Index robot's own copy |
| No master key to a vault | Setting a vault up deletes the key that deployed it |
| Deterministic scoring | The risk engine has no I/O and no LLM; methodology changes bump a version |
| Usage is counted, callers are not | Counts per route and outcome only: never an address, an IP or a key ([how](docs/DEPLOYMENT.md)) |

Found a security issue? Report it privately: see [SECURITY.md](SECURITY.md).

## Solana sell check

Listings add up both sides of a pool and price the token's side at the token's own price, so a pool
holding billions of a token against $5 lists billions. On 9 December 2026 a token spelling USDT in
Armenian, Cyrillic and Cherokee letters listed $12.45 billion of liquidity and held $6.30. The sell
check counts only what a seller could take out, then judges one sale ($1,000, or `?amountUsd=`).
On 13 December only one of its pools with real money had traded in 24 hours, and it held less than a
cent:

![The Scan page blocks a token that spells USDT with look-alike letters. Listings show $2.3 billion of liquidity, and a seller can count on $0.00.](docs/images/sell-check-block.png)

| Each pool, and why it does not count | A token with real money behind it |
| --- | --- |
| ![The fake token's pools. One lists $616.1 million and holds $1.35.](docs/images/sell-check-pools.png) | ![The Scan page allows JUP. Selling $1,000 of it would fetch $999.36.](docs/images/sell-check-allow.png) |

The same check from the API:

```bash
curl https://svalin-api.noobshole.workers.dev/v1/demo/sell/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN
```

The answer has a verdict with reasons, the real money against the listed liquidity, what $1K, $10K
and $100K would fetch, the issuer's powers, and every pool read, each counted or left out with the
reason. For a tokenized stock, fund or stablecoin from an issuer CoinGecko lists, whose keys hold
every power, it names the issuer and lists those powers as info that never changes the verdict.
Agents get it as the free `svalin_sell_check` tool in `svalin-mcp`. The rules are one pure
function, documented in [the methodology](docs/RISK_METHODOLOGY.md#solana-sell-check).

### Where the pools come from

The live API asks Meteora, Raydium and Orca for their own pool lists and reads PumpSwap's pools on
Solana, because PumpSwap publishes no list
([`exchange-pools.ts`](apps/api/src/sell/exchange-pools.ts)). Solana says whether a pool was in use a
day ago where the exchange does not, and Pyth's accounts there price SOL, USDC and USDT. If an exchange
is down and the rest cannot carry the sale, the answer is an error, never a verdict. Until 31 December
2026 the live pools came from CoinGecko. The API still reads them there when it has a CoinGecko key,
unless `SELL_POOLS=exchanges` is set. Every answer names its source.

### How CoinGecko API is used

The first four points apply when the pools come from CoinGecko. The last one applies always.

- `/onchain/networks/solana/tokens/{mint}/pools` lists the token's pools with each pool's age, its
  24-hour buys and sells, its listed liquidity and the token's price in it.
- `/onchain/networks/solana/pools/multi/{pools}?include_composition=true` gives both sides' balances.
  The SOL, USDC or USDT side is the real money. A pool paired with another token, such as WBTC or a
  tokenised share, counts for what that token itself sells for, read the same way, one step and no
  further.
- `/onchain/simple/networks/solana/token_price/{mints}` prices SOL, USDC and USDT once per answer. If
  it leaves one of them out, that coin's own `/onchain/networks/solana/tokens/{mint}` gives its price.
- Three calls for most tokens, up to seven when a token trades mainly against others, and answers are
  reused for a minute. A pool the list gave within
  the last hour but leaves out now is still read by its address, in the same balance call, and
  marked `remembered`, because the list now and then drops a pool for a while. The CoinGecko
  reader is one file, [`apps/api/src/sell/coingecko.ts`](apps/api/src/sell/coingecko.ts). Nothing
  else an answer uses depends on CoinGecko's formats.
- Ahead of time, not per answer, `/coins/categories/list`, `/coins/markets?category=` and
  `/coins/list?include_platform=true` build the list of tokens CoinGecko files under known issuers
  of tokenized assets, such as xStocks and Ondo
  ([`scripts/solana-issuers.mjs`](packages/chain-config/scripts/solana-issuers.mjs)).

### How Solana is used

- The token's mint is read from Solana with `getAccountInfo`, at a slot every answer names: its mint
  and freeze authorities, and the Token-2022 extensions that can stop or tax a sale (permanent
  delegate, transfer fee, transfer hook, pausable, non-transferable, frozen by default).
- Each pool's own token accounts are read with `getMultipleAccounts`, and the lower of the listing
  and the chain counts. A listing can go on showing money after it has left: on 13 December the
  CHONKS pool still listed 319 SOL, and Solana showed 0.000001. Such a pool is marked `emptied`.
- Money is recognised by its mint address on Solana (wrapped SOL, USDC, USDT), never by name, and a
  symbol that reads as a well-known Solana token's, with a different mint, is flagged.

### What is new since 1 December 2026

The whole Solana sell check, built from 9 December. The NEAR checks, the Index and the vault came
before it.

- **The free route.** `GET /v1/demo/sell/{mint}`, with its own 30 checks a day.
- **The rules and the CoinGecko reader.** [`apps/api/src/sell`](apps/api/src/sell), with tests in
  [`sell.test.ts`](apps/api/test/sell.test.ts).
- **The agent tool.** `svalin_sell_check` in [`svalin-mcp`](packages/mcp).
- **Listed issuers.** A tokenized stock, fund or stablecoin from an issuer CoinGecko lists gets its
  issuer's powers as info, which never changes the verdict, and an unlisted copy keeps its cautions.
- **The payee check.** On Solana it now blocks trading pools and the burn address, and cautions on an
  address a program controls.
- **The website.** The verdict on the [Scan page](https://svalin.noobshole.workers.dev/scan) and
  [how it works](https://svalin.noobshole.workers.dev/docs/sell-check).

## How NEAR is used

- The vault is a NEAR contract, and the agent holds a function-call key that can only ask.
- A payee the vault has never paid is checked in a TEE through [OutLayer](https://outlayer.ai).
- The vault pays Solana sellers through NEAR Chain Signatures, so no Solana key exists.
- The exam's agent is a model on NEAR AI Cloud whose hardware is attested and whose answers are
  signed.
- Editions are sealed in a NEAR contract, and paid calls settle in USDC on NEAR.

## Libraries, services and AI assistance

- **API and MCP server:** [Hono](https://hono.dev), [Zod](https://zod.dev), the x402 packages
  (`@x402/core`, `@x402/hono`, `@x402/fetch`, `@x402/extensions`, `@x402/near`, `@x402/svm`,
  `@coinbase/x402`), `@solana/kit`, and the
  [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk).
- **Website:** Next.js, React, Tailwind CSS, lucide-react, clsx, tailwind-merge and uqr.
- **Guard:** near-sdk 5.30.0, serde, sha2, wasi-http-client, p256 (tests only), and a pinned copy
  of NEAR Connect (MIT) on the vault page. The demo agent uses only Node's own modules.
- **Services:** Helius, the pool lists of Meteora, Raydium and Orca, Pyth's prices on Solana and
  CoinGecko's API (for the Solana sell check), FastNEAR,
  Rhea Finance (formerly Ref Finance), Intear (the Index's prices while Rhea's API refuses its
  robot), NearBlocks (the Index's holder counts), the FastNEAR and x402.org facilitators, OutLayer,
  NEAR Chain Signatures, NEAR AI Cloud, Cloudflare Workers and GitHub Actions.
- **AI assistance:** Svalin is built with an AI coding assistant (Claude Code), directed by its
  founder, and checked by the tests above and by live runs on testnet. When an Anthropic API key
  is configured, `/v1/brief` uses Claude to word its summary; no model computes a score, a grade
  or a vault decision.

## Limits

- Testnet only, and no outside audit yet.
- The vault cannot judge what a seller delivered: wrong data and paid-but-not-delivered get through.
- Solana payments trust NEAR's signing network.
- On testnet the token market is a stand-in, because the graded tokens trade only on mainnet.
- On NEAR, a token with no real pool counts as unpriced, so an account full of airdropped junk
  shows low data coverage, not a fake fortune.
- More in [guard/README.md](guard/README.md#what-it-does-not-do) and
  [docs/RISK_METHODOLOGY.md](docs/RISK_METHODOLOGY.md).

## Documentation

| Document | For |
| --- | --- |
| [Website docs](https://svalin.noobshole.workers.dev/docs) | Calling the hosted API: routes, prices, passes, MCP |
| [guard/README.md](guard/README.md) | The vault: rules, exam results, how to run it |
| [Risk methodology](docs/RISK_METHODOLOGY.md) | How scores and grades are computed |
| [Architecture](ARCHITECTURE.md) | The API's request pipeline |
| [Deployment](docs/DEPLOYMENT.md) | Running your own copy |
| [MCP server](packages/mcp#readme) | Installing and configuring `svalin-mcp` |

## License

[Apache License 2.0](LICENSE); see [NOTICE](NOTICE). Svalin reports exposures. It is not financial
advice.
