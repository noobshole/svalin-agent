import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { DocPage } from "@/components/doc-page";

export const metadata: Metadata = {
  title: "Errors — Svalin docs",
  description: "The shape of a Svalin API error, every status and code it can return, and why a failed call is never charged.",
};

const ERROR_EXAMPLE = `{
  "error": "Route not found.",
  "code": "not_found",
  "hint": "GET / lists every endpoint."
}`;

const STATUSES: { status: string; codes: string[]; meaning: ReactNode }[] = [
  { status: "400", codes: ["invalid_address", "invalid_payer", "chain_mismatch", "invalid_amount", "invalid_contract", "amount_needs_paid_route", "invalid_methodology", "invalid_code", "invalid_plan", "not_solana", "not_a_token", "is_money"], meaning: "The request is wrong. Fix it and send it again." },
  { status: "401", codes: ["missing_key", "invalid_key", "unknown_key", "key_ended"], meaning: "The key is missing, not known or has ended. Send a valid key, or leave the header out and pay per call." },
  {
    status: "402",
    codes: [],
    meaning: (
      <>
        Payment is required. See <Link href="/docs/paying">Paying per call</Link>.
      </>
    ),
  },
  { status: "404", codes: ["not_found", "unknown_plan", "not_in_index", "not_in_edition", "near_not_accepted", "account_not_found"], meaning: "There is no such route, pass or NEAR account, or the token is not in the latest Index edition or the newest edition on NEAR." },
  { status: "405", codes: ["method_not_allowed"], meaning: "Paid routes answer GET only. Send the same request as GET." },
  { status: "409", codes: ["other_plan"], meaning: "This key is on another plan. Renew it on its own plan." },
  { status: "422", codes: ["token_address", "not_a_wallet"], meaning: "This is a token, a token account, a program or a trading pool, not a wallet. For a NEAR token, the answer carries its grade." },
  { status: "429", codes: ["demo_limit_reached", "sell_limit_reached", "pro_daily_limit", "key_used_up", "too_many_requests", "too_many_refused_keys"], meaning: "A limit was reached. Daily calls come back at 00:00 UTC. Retry-After says when to try a free route again." },
  { status: "500", codes: ["internal_error"], meaning: "Something failed on Svalin’s side." },
  { status: "501", codes: ["chain_not_supported"], meaning: "This instance does not cover that chain." },
  { status: "502", codes: ["upstream_unavailable", "upstream_error"], meaning: "A data provider did not answer. Try again in a minute." },
  {
    status: "503",
    codes: ["upstream_rate_limited", "payments_not_configured", "facilitator_unavailable", "keys_unavailable", "checkout_busy", "index_unavailable", "proofs_unavailable", "pool_data_unavailable", "pool_data_rate_limited", "busy", "trial_not_started", "renewal_not_recorded"],
    meaning:
      "A service is busy or not available. Try again shortly. One code is different. With renewal_not_recorded your payment went through and is credited by hand, so do not pay again.",
  },
];

export default function ErrorsPage() {
  return (
    <DocPage
      contents={[
        ["shape", "The shape of an error"],
        ["codes", "Statuses and codes"],
        ["charges", "Failed calls are not charged"],
      ]}
      lede="Every error is JSON, with a plain message and a stable code."
      path="/docs/errors"
      title="Errors"
    >
      <h2 id="shape">The shape of an error</h2>
      <pre>
        <code>{ERROR_EXAMPLE}</code>
      </pre>
      <p>
        <code>error</code> is for people, <code>code</code> is for programs, and <code>hint</code>, when there is one, says what to do next.
      </p>

      <h2 id="codes">Statuses and codes</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Status</th>
              <th>Code</th>
              <th>Meaning</th>
            </tr>
          </thead>
          <tbody>
            {STATUSES.map((row) => (
              <tr key={row.status}>
                <td>{row.status}</td>
                <td className={row.codes.length === 0 ? "max-sm:!hidden" : undefined}>
                  {row.codes.map((code) => (
                    <code className="block max-sm:mr-3 max-sm:inline-block" key={code}>
                      {code}
                    </code>
                  ))}
                </td>
                <td>{row.meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 id="charges">Failed calls are not charged</h2>
      <p>Bad input is rejected before any payment, and a call that fails is never settled. A call made with a pass that fails is not counted.</p>
    </DocPage>
  );
}
