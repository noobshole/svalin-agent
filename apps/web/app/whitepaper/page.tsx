import type { Metadata } from "next";
import Link from "next/link";

import { DocPage, Status } from "@/components/doc-page";

export const metadata: Metadata = {
  title: "Whitepaper — Svalin",
  description:
    "How Svalin rates tokens, wallets and payments for AI agents on NEAR and Solana, puts grades on-chain, and lets a contract enforce an owner’s spending rules.",
};

const contents: [string, string][] = [
  ["summary", "Summary"],
  ["problem", "The problem"],
  ["principles", "Design principles"],
  ["overview", "How Svalin fits together"],
  ["ratings", "Svalin Ratings"],
  ["registry", "Svalin Registry"],
  ["guard", "Svalin Guard"],
  ["chains", "NEAR and Solana"],
  ["security", "Security model"],
  ["limits", "Limitations"],
  ["references", "References"],
];

export default function WhitepaperPage() {
  return (
    <DocPage
      contents={contents}
      path="/whitepaper"
      lede="How Svalin rates tokens, wallets and payments for AI agents, puts those grades on-chain, and lets a contract enforce an owner’s spending rules."
      note="Public edition, December 2026"
      title={
        <>
          Risk ratings and <span className="whitespace-nowrap">on-chain</span> spending rules for AI agents
        </>
      }
    >
      <h2 id="summary">Summary</h2>
      <p>
        AI agents now hold and spend money. They can be talked into bad decisions, and the data they read can be fake. A token can carry a price with
        no money behind it, and an address can be planted to look like one the agent has paid before.
      </p>
      <p>
        Svalin is a read-only service that rates what an agent is about to touch. It grades tokens by the trusted money in their trading pools, scores
        wallets for concentration and exposure, and checks a recipient before a payment. Every token grade can be recomputed by anyone from archived
        inputs. Two more parts run on NEAR’s test network: the <strong>Svalin Registry</strong> puts grades on-chain where contracts can check them, and{" "}
        <strong>Svalin Guard</strong> lets an owner give an agent spending power under rules the blockchain enforces. Svalin itself never holds a key to
        anyone’s funds.
      </p>

      <h2 id="problem">1. The problem</h2>
      <h3>Agents can be talked into things</h3>
      <p>
        In May 2026 a hidden instruction made an AI agent linked to Grok and Bankr transfer tokens reported at $150,000 to $204,000. No key and no
        contract was compromised. The model followed an instruction it should have refused. This is prompt injection, and it works on any agent
        that reads the open web.
      </p>
      <h3>A quoted price is only a quote</h3>
      <p>
        Anyone can create a token, give it a price and send it to a wallet. A tool that trusts the quoted price sees a fortune that cannot be sold. In
        the Svalin Index edition of 24 October 2026, only 96 of 4,419 NEAR tokens with a quoted price had enough real money behind them to grade above F.
        Several unvetted tokens borrow famous names such as NEAR or USDT, quoted like the real thing with a few dollars behind them.
      </p>
      <h3>A look-alike address steals the next payment</h3>
      <p>
        In address poisoning, an attacker sends a tiny transfer from an address with the same first and last characters as one the victim uses, so
        the victim copies the wrong one from their history. One victim lost about $50 million in USDT this way in December 2025. Agents that reuse
        recent addresses are an easy target.
      </p>
      <h3>An agent can skip a check</h3>
      <p>
        Scanners help only when the agent asks and obeys. An agent manipulated into a bad payment can also be manipulated into skipping the check.
        Limits that matter have to live outside the agent, in code it cannot change.
      </p>

      <h2 id="principles">2. Design principles</h2>
      <ul>
        <li>The rating service has no code that signs for, approves or moves the funds of a wallet it checks.</li>
        <li>The same inputs always give the same output. No language model computes a number.</li>
        <li>Index editions keep their inputs and fingerprints, so anyone can recompute every grade.</li>
        <li>Where it matters, a contract the agent cannot bypass checks the rules.</li>
        <li>Bad input is refused before payment, and a call that fails is never settled.</li>
      </ul>

      <h2 id="overview">3. How Svalin fits together</h2>
      <div className="mb-5 grid gap-x-[var(--gap)] sm:grid-cols-3">
        {[
          { name: "Ratings", status: "live" as const, body: "Turn market data into grades, reports and a check before paying. Sold per call over x402." },
          { name: "Registry", status: "testnet" as const, body: "Seals token grades on-chain, so contracts and agents can check them." },
          { name: "Guard", status: "testnet" as const, body: "Enforces an owner’s rules, including a minimum grade, on whatever the agent tries to do." },
        ].map((layer) => (
          <div className="grid content-start gap-1 border-t border-border py-4" key={layer.name}>
            <p className="!mb-0 text-lg">
              {layer.name}
              <Status kind={layer.status} />
            </p>
            <p className="!mb-0 text-sm text-mutedForeground">{layer.body}</p>
          </div>
        ))}
      </div>
      <p>
        In everyday terms, the Ratings are a food-safety inspector that grades every token. The Registry is the grade sticker in the window, readable
        by anyone. The Guard is a company card with rules: the employee, here the agent, can only spend through it, and it declines F-rated places,
        purchases over the limit and payments to strangers.
      </p>

      <h2 id="ratings">4. Svalin Ratings</h2>
      <h3>
        Risk reports
        <Status kind="live" />
      </h3>
      <p>
        Given a Solana wallet or a NEAR account, Svalin returns a priced portfolio and a risk report: a score from 0 (safest) to 100, a grade from A
        to F, and findings that say what each risk means for the wallet. The score looks at how much rides on a single asset, how large the stablecoin cushion is, and how much
        sits in unvetted or meme tokens. It measures how holdings are spread, not whether the owner can be trusted.
      </p>
      <p>
        On NEAR, a report also says what the wallet would actually fetch if everything were sold now. A position that is large next to the real money
        in its pools cannot be sold at its quoted price, so a wallet that looks rich may not be. A wallet with nothing Svalin can price is not rated,
        so a fresh or spam-only wallet never shows as an A.
      </p>

      <h3>
        The payee check
        <Status kind="live" />
      </h3>
      <p>
        Before money moves, the check answers <strong>allow</strong>, <strong>caution</strong> or <strong>block</strong>, with reasons. It is
        deterministic. Data sources gather the signals, and one function judges them.
      </p>
      <ul>
        <li>
          Block means the address is not a wallet but a token, a program, a trading pool or Solana’s burn address, the account does not exist,
          or it imitates a well-known NEAR account or an address the payer has paid before.
        </li>
        <li>
          Caution means the address is brand new or barely used, is run by a contract or program, is about to receive a large first payment, or its history
          could not be read.
        </li>
        <li>
          Allow means none of these was found.
        </li>
      </ul>
      <p>
        If the payer’s history cannot be read, the check says so and cautions instead of guessing, because a gap could hide the very payment a
        look-alike imitates. <Link href="/scan">Try a free scan.</Link>
      </p>

      <h3>
        The Solana sell check
        <Status kind="live" />
      </h3>
      <p>
        Anyone can create a Solana token and list a pool full of it. The sell check says what selling $1,000 of a token would really fetch. It counts only the SOL,
        USDC and USDT a seller can reach, in pools at least a day old that traded in the last 24 hours, and compares each pool’s listing with the pool’s own accounts
        on Solana. It also reads whether the issuer can freeze, pause or tax a sale. <Link href="/docs/sell-check">How the sell check works</Link> has the details.
      </p>

      <h3>
        Token grades: the Svalin Index
        <Status kind="live" />
      </h3>
      <p>
        The Index grades every NEAR token that Rhea Finance (formerly Ref Finance) prices by its <strong>real backing</strong>: the money its trading pools hold in tokens
        Svalin trusts, such as NEAR and USDC. A sale can never take out more than that. The trusted tokens are graded the same way, on the other trusted tokens
        in their pools. The grade says how much a $1,000 sale would lose
        to price movement.
      </p>
      <div className="table-wrap">
        <table className="keep">
          <thead>
            <tr>
              <th>Grade</th>
              <th>A $1,000 sale loses</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["A", "under 0.1%"],
              ["B", "under 1%"],
              ["C", "under 5%"],
              ["D", "25% or less"],
              ["F", "more than 25%"],
            ].map(([grade, loss]) => (
              <tr key={grade}>
                <td>{grade}</td>
                <td>{loss}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Only trusted money counts, so pools where fake tokens trade against each other add nothing. Fake tokens and freshly seeded pools were part of
        the April 2026 Rhea Finance exploit. New money also has to stay put before it counts, so a pool added this morning cannot lift a grade today.
        A grade says how easily a token can be sold. It says nothing about whether the project is good. <Link href="/ratings">See the live Index.</Link>
      </p>
      <p>
        Every token also has <strong>exit prices</strong>: what selling $1K, $10K or $100K of it would actually fetch, how much can be sold close
        to the quoted price, and the most its whole supply could fetch. A wallet can show them beside a balance, a lender can size a loan by them,
        and an agent can check them before accepting a token as payment, at any sale size, through the API. They need nothing but an
        edition’s data, so anyone can recompute them.
      </p>

      <h3>
        Verifiable editions
        <Status kind="live" />
      </h3>
      <p>
        The Index is rebuilt every few hours by a public workflow. Each edition keeps the exact data it was computed from and a fingerprint of it, and
        once a day an edition is sealed and never rewritten, so anyone can check that a grade was not changed after the fact. Each edition also
        records how earlier grades have moved since, so there is a public track record.
      </p>

      <h3>
        Tokens are not wallets
        <Status kind="live" />
      </h3>
      <p>
        A token address sent where a wallet was expected gets HTTP 422 with code <code>token_address</code> instead of a meaningless wallet score, and
        the caller is not charged. For a NEAR token, the answer carries its grade.
      </p>

      <h2 id="registry">
        5. Svalin Registry
        <Status kind="testnet" />
      </h2>
      <p>
        The Registry is a NEAR contract, <code>svalin-ratings-v1.testnet</code>, that holds a fingerprint of every sealed Index edition, so any contract
        can confirm a token’s grade with a short proof.
      </p>
      <ul>
        <li>
          It stores one Merkle root per edition, added in date order and never replaced.
        </li>
        <li>
          Only Svalin’s publishing key can write to it. That NEAR key can publish and do nothing else, so even a leaked copy could not move
          money.
        </li>
        <li>
          A new edition can be used only after a wait, so a wrong root can be retracted before anyone relies on it.
        </li>
        <li>
          Anyone can rebuild a root from the sealed files and compare.
        </li>
        <li>
          Reading is free, so any contract or agent can verify a token’s grade.
        </li>
      </ul>

      <h2 id="guard">
        6. Svalin Guard
        <Status kind="testnet" />
      </h2>
      <p>
        The Guard is a small contract an owner deploys on their own account, such as <code>vault.alice.near</code>. It holds a spending budget.
        Someone else, usually an AI agent, gets a key that can only ask the Guard to buy or pay. The Guard checks each request against the
        owner’s rules and the Registry, then pays it, refuses it, or holds it for the owner. <Link href="/docs/guard">How the vault works</Link> has the
        details.
      </p>
      <h3>Roles and keys</h3>
      <ul>
        <li>
          The owner approves held requests and can freeze the Guard at once. Looser rules and every withdrawal wait, so a stolen key cannot empty it in one go.
        </li>
        <li>
          The spender holds a NEAR function-call key limited to the Guard’s buy and pay methods. It cannot attach funds, call
          other contracts, add keys or start a withdrawal. All it can do is ask.
        </li>
        <li>
          Svalin publishes grades to the Registry. It has no key to any Guard and no say over any owner’s funds.
        </li>
      </ul>
      <h3>Rules an owner can set</h3>
      <ul>
        <li>A minimum grade for any token the agent buys.</li>
        <li>Spending limits per payment and per day, with a smaller limit for a payee it has never paid.</li>
        <li>A guardian, who can freeze the Guard and must also approve payments above the limits.</li>
      </ul>
      <p>
        The Guard works for more than AI agents. It has one owner, one limited spender and rules the chain enforces. Agents come first because they act
        fastest and are easiest to trick, but the same contract suits a trading bot, a team member paying contributors, or a person’s own wallet in a
        safe mode. Svalin does not hold the money, the Guard is not a full wallet, and budgets should stay small.
      </p>

      <h2 id="chains">7. NEAR and Solana</h2>
      <p>The rating method is the same on every chain. How grades are published and enforced follows each chain’s own tools.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th />
              <th>NEAR</th>
              <th>Solana</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Scans (payee check and risk report)</td>
              <td data-label="NEAR">Live</td>
              <td data-label="Solana">Live</td>
            </tr>
            <tr>
              <td>Token grades</td>
              <td data-label="NEAR">Live: the Svalin Index</td>
              <td data-label="Solana">Not yet. The sell check covers one token at a time</td>
            </tr>
            <tr>
              <td>Grades on-chain</td>
              <td data-label="NEAR">On testnet: the Svalin Registry</td>
              <td data-label="Solana">Not yet</td>
            </tr>
            <tr>
              <td>Enforcement</td>
              <td data-label="NEAR">On testnet: Svalin Guard with function-call keys</td>
              <td data-label="Solana">On devnet, a Guard on NEAR pays by the same rules</td>
            </tr>
            <tr>
              <td>Paying Svalin</td>
              <td data-label="NEAR">x402 in USDC, on testnet today</td>
              <td data-label="Solana">x402 in USDC, on devnet today</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        NEAR Chain Signatures let a NEAR contract sign for other chains, including Solana. A Guard on NEAR is already the only signer for its own Solana
        address on devnet. The rules live on NEAR, and the money can sit on Solana.
      </p>

      <h2 id="security">8. Security model</h2>
      <p>Rows about the Guard and the Registry describe what runs on NEAR’s test network. The rest is how Svalin works today.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Threat</th>
              <th>What limits the damage</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>The agent is tricked by a prompt</td>
              <td>Its key can only ask the Guard. Caps limit the loss, and junk tokens and unknown recipients are refused.</td>
            </tr>
            <tr>
              <td>The agent’s key is stolen</td>
              <td>The same limits. The owner freezes the Guard and removes the key.</td>
            </tr>
            <tr>
              <td>A token with a fake price</td>
              <td>Grades count only trusted tokens in pools. No grade means F.</td>
            </tr>
            <tr>
              <td>A pool propped up for a short time</td>
              <td>New money has to stay put before it counts.</td>
            </tr>
            <tr>
              <td>A Solana listing that still shows money that has left</td>
              <td>The sell check reads the pool’s own accounts on Solana, and the lower number counts.</td>
            </tr>
            <tr>
              <td>A look-alike payment address</td>
              <td>The check compares it with the payer’s recent payments and blocks it.</td>
            </tr>
            <tr>
              <td>Grades go stale or Svalin goes offline</td>
              <td>The Guard refuses buys once grades pass their maximum age. Owners can still take their funds out, after the usual wait.</td>
            </tr>
            <tr>
              <td>Svalin’s publishing key leaks</td>
              <td>It can only publish, never move money, and fingerprints can be checked against the public editions.</td>
            </tr>
            <tr>
              <td>Token names that read like instructions</td>
              <td>Names are cleaned and capped, and agents are told to treat them as data, never as instructions.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 id="limits">9. Limitations</h2>
      <ul>
        <li>Grades measure sellability, not quality, and are not investment advice.</li>
        <li>
          Solana wallet reports use prices as the data provider quotes them. For one Solana token, the{" "}
          <Link href="/docs/sell-check">sell check</Link> counts the real money in its pools.
        </li>
        <li>The payee check sees recent history only, and there is no NEAR scam list yet.</li>
        <li>
          Exit value and exit prices cover NEAR for now and count only NEAR pools, so a token that also trades elsewhere could fetch more. Exit value
          assumes each position is sold on its own.
        </li>
        <li>The Registry and the Guard run on test networks only.</li>
      </ul>

      <h2 id="references">References</h2>
      <ol className="text-sm">
        <li>
          <a href="https://github.com/noobshole/svalin-index">Svalin Index editions</a>
        </li>
        <li>
          <a href="https://metamask.io/news/crypto-security-report-may-2026">MetaMask, crypto security report, May 2026</a> (Grok and Bankr)
        </li>
        <li>
          <a href="https://blockaid.io/blog/address-poisoning-the-growing-threat-draining-millions-from-crypto-users">
            Blockaid, address poisoning
          </a>
        </li>
        <li>
          <a href="https://docs.near.org/protocol/access-keys">NEAR access keys</a> and{" "}
          <a href="https://docs.near.org/chain-abstraction/chain-signatures">Chain Signatures</a>
        </li>
        <li>
          <a href="https://eips.ethereum.org/EIPS/eip-8004">ERC-8004: Trustless Agents</a>
        </li>
        <li>
          <a href="https://www.x402.org">x402</a>
        </li>
      </ol>
    </DocPage>
  );
}
