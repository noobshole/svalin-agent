/**
 * Known issuers of tokenized assets on Solana: stocks, funds, pre-IPO stocks, stablecoins. Their
 * tokens are made with powers like freezing, taking back, pausing and minting, so the sell check
 * lists those powers as information instead of counting them against the token, but only when
 * CoinGecko lists the mint under the issuer and every power on it is held by that issuer's keys.
 * The list is built by scripts/solana-issuers.mjs; a token missing from it gets the plain rules.
 */
import type { IssuedKind } from "@svalin-agent/shared";

import { SOLANA_ISSUED_TOKENS, SOLANA_ISSUERS } from "./solana-issuers.js";

export type { IssuedKind };

export type SolanaIssuer = {
  name: string;
  /** The CoinGecko category that lists its tokens. */
  category: string;
  /** Every key that holds a power on one of its listed tokens, read from Solana when the list was built. */
  keys: readonly string[];
};

export type IssuedToken = { issuer: SolanaIssuer; kind: IssuedKind };

/** The issuer CoinGecko lists this mint under, or undefined. Whether its keys still match is the caller's check. */
export function lookupIssuedToken(mint: string): IssuedToken | undefined {
  const entry = Object.hasOwn(SOLANA_ISSUED_TOKENS, mint) ? SOLANA_ISSUED_TOKENS[mint] : undefined;
  const issuer = entry ? SOLANA_ISSUERS[entry[0]] : undefined;
  return entry && issuer ? { issuer, kind: entry[1] } : undefined;
}

export { SOLANA_ISSUED_TOKENS, SOLANA_ISSUERS };
