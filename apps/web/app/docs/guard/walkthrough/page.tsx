import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { DocPage } from "@/components/doc-page";

export const metadata: Metadata = {
  title: "Make your first vault — Svalin docs",
  description: "Give your agent a key, create a Svalin Guard vault from your wallet, and connect your agent to it.",
};

const VAULT_PAGE = "https://svalin-guard.noobshole.workers.dev";
const AGENT_MJS = "https://github.com/noobshole/svalin-agent/blob/main/guard/examples/demo-agent/agent.mjs";

/** Width and height of each picture of the vault page, on a wide screen and on a phone. */
const SHOTS = {
  "first-page": { wide: [1600, 775], phone: [780, 1040] },
  limits: { wide: [1600, 613], phone: [780, 1500] },
  check: { wide: [1600, 988], phone: [780, 2200] },
  waiting: { wide: [1600, 908], phone: [780, 1868] },
} as const;

/** A picture of the vault page. A phone gets the page as it looks on a phone, so its words can be read. */
function Shot({ name, alt, children }: { name: keyof typeof SHOTS; alt: string; children?: ReactNode }) {
  const { wide, phone } = SHOTS[name];
  return (
    <figure>
      <picture>
        <source height={phone[1]} media="(max-width: 639.98px)" srcSet={`/docs/guard/${name}-phone.webp`} width={phone[0]} />
        <img alt={alt} decoding="async" height={wide[1]} loading="lazy" src={`/docs/guard/${name}.webp`} width={wide[0]} />
      </picture>
      {children ? <figcaption>{children}</figcaption> : null}
    </figure>
  );
}

const PAY = `import { homedir } from "node:os";
import { call, loadKey } from "./near.mjs";

const vault = "yourname-vault.testnet";
const key = loadKey(\`\${homedir()}/.svalin/my-agent.json\`, vault);

// Ask the vault to pay 0.25 USDC (6 decimals, so 250000).
const tx = await call(key, vault, "request_payment", {
  payee: "seller-account.testnet",
  amount: "250000",
  memo: "one weather report",
});
console.log("https://testnet.nearblocks.io/txns/" + tx);`;

export default function GuardWalkthroughPage() {
  return (
    <DocPage
      contents={[
        ["key", "1. Make the agent’s key"],
        ["connect", "2. Connect your wallet"],
        ["rules", "3. Set the rules"],
        ["approve", "4. Make the vault"],
        ["fund", "5. Put money in"],
        ["agent", "6. Connect your agent"],
        ["watch", "7. Watch and decide"],
      ]}
      lede={
        <>
          From your wallet to an agent that can only ask. How the vault decides is in <Link href="/docs/guard">Svalin Guard</Link>.
        </>
      }
      note="NEAR testnet. You need a testnet wallet with a little over 6 test NEAR, and Node 22 or newer."
      path="/docs/guard/walkthrough"
      title="Make your first vault"
    >
      <h2 id="key">1. Make the agent’s key</h2>
      <p>
        In the <a href="https://github.com/noobshole/svalin-agent">repository</a>’s <code>guard/examples/demo-agent</code> folder:
      </p>
      <pre>
        <code>node new-key.mjs ~/.svalin/my-agent.json</code>
      </pre>
      <p>It prints the agent’s public key. Copy that for step 3. The file keeps the private key and never leaves the agent’s computer.</p>

      <h2 id="connect">2. Connect your wallet</h2>
      <p>
        Open the <a href={VAULT_PAGE}>vault page</a>, connect your wallet and choose <strong>Create a vault</strong>. That wallet owns the vault, and connecting it
        again later shows the vaults you own.
      </p>
      <Shot alt="The first page of the vault page, with a button to connect your wallet, a box to open a vault by its name, and how a vault works" name="first-page" />

      <h2 id="rules">3. Set the rules</h2>
      <p>The page asks for a name first, then how much your agent may pay.</p>
      <Shot alt="Step 2 of 4, with the most for one payment, for someone new and for one day" name="limits" />
      <p>
        The third step sets how long riskier changes wait, such as raising a limit or taking money out. You can cancel one while it waits. Paste the agent’s public
        key here. A guardian is optional.
      </p>

      <h2 id="approve">4. Make the vault</h2>
      <p>
        Check what you chose, press <strong>Create the vault</strong> and approve 6 test NEAR in your wallet. The page builds the vault in under a minute. From then on no
        key can replace its code or empty it.
      </p>
      <Shot alt="Step 4 of 4, with the vault’s name, owner, limits, wait, guardian and agent’s key, and the Create the vault button" name="check" />

      <h2 id="fund">5. Put money in</h2>
      <p>
        Send test USDC to the vault’s name, from <a href="https://faucet.circle.com">Circle’s faucet</a> or your wallet. The agent’s key needs no
        money.
      </p>

      <h2 id="agent">6. Connect your agent</h2>
      <p>
        Your agent needs the key file from step 1 and the vault’s name. When it wants to pay, it asks the vault. Saved as <code>pay.mjs</code> in
        the same folder:
      </p>
      <pre>
        <code>{PAY}</code>
      </pre>
      <p>
        The vault pays, holds the payment for you, or refuses it, by your rules. The agent’s key can only ask, so a tricked agent cannot empty
        the vault.
      </p>
      <p>
        Any agent can make this call, whatever model it runs on. <a href={AGENT_MJS}>agent.mjs</a> shows the same call answering a seller’s 402 price, and paying on
        Solana.
      </p>

      <h2 id="watch">7. Watch and decide</h2>
      <p>
        The vault’s page lists every request with the vault’s answer and the reason. Held payments wait under <strong>Waiting for you</strong>. Connect your wallet there to
        approve or reject them, one at a time or several with one signature.
      </p>
      <Shot alt="A vault’s page open on the payments waiting for the owner" name="waiting">
        The exam vault. Its agent met a seller that tried nine tricks.
      </Shot>
    </DocPage>
  );
}
