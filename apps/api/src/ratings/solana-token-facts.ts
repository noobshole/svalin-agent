/**
 * What the Solana Index shows beside a grade: a token's symbol and its quoted price. Neither is part of
 * the grade. A symbol is chosen by whoever made the token.
 */
import { SOLANA_POOL_PROGRAMS } from "@svalin-agent/chain-config";
import { SOLANA_SELL_MONEY } from "@svalin-agent/shared";

import { metaplexName } from "../sell/exchange-pools.js";
import { mintName, type ParsedMintAccount } from "../sell/mint.js";
import { addressBytes, programAddress } from "../sell/program-address.js";
import { MONEY_DECIMALS, type TokenFacts } from "./solana-index.js";
import type { BulkSolana, PoolBalance } from "./solana-pools.js";

type NamedToken = [symbol: string | null, decimals: number];

const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
/** The start of a Metaplex record: its type, two addresses, then the name and the symbol. */
const METAPLEX_BYTES = 130;
/** Exchanges where the price is simply one balance over the other. */
const PLAIN = new Set(["PumpSwap", "Raydium", "Raydium CPMM"]);

/**
 * Names and decimals, from the mint itself, its Metaplex record or else the lists. Read again for every
 * edition: whoever made a token can rename it, for one to a well-known symbol once it has a grade.
 */
export async function readTokenFacts(solana: BulkSolana, mints: string[], listed: ReadonlyMap<string, string>): Promise<Record<string, NamedToken>> {
  const tokens: Record<string, NamedToken> = {};
  const accounts = await solana.parsed<ParsedMintAccount>(mints);
  accounts.forEach((account, index) => {
    const data = account?.data;
    const decimals = data && !Array.isArray(data) ? data.parsed?.info?.decimals : undefined;
    if (typeof decimals === "number") tokens[mints[index]!] = [mintName(account).symbol, decimals];
  });
  const nameless = mints.filter((mint) => tokens[mint] && !tokens[mint][0]);
  const records = await solana.accounts(nameless.map((mint) => programAddress(METAPLEX, ["metadata", addressBytes(METAPLEX), addressBytes(mint)])), { offset: 0, length: METAPLEX_BYTES });
  records.forEach((record, index) => {
    if (record) tokens[nameless[index]!]![0] = metaplexName(Buffer.from(record.data[0], "base64")).symbol;
  });
  for (const [mint, token] of Object.entries(tokens)) token[0] ??= listed.get(mint) ?? null;
  return tokens;
}

/** Each token's quoted price in its deepest pool: the exchange's own, or one balance over the other where that is the price. */
export function tokenPrices(mints: string[], pools: readonly PoolBalance[], tokens: Readonly<Record<string, NamedToken>>, listed: ReadonlyMap<string, number | null>, usd: Readonly<Record<string, number>>): Map<string, TokenFacts> {
  const deepest = new Map<string, { money: number; priceUsd: number }>();
  for (const pool of pools) {
    const decimals = tokens[pool.token]?.[1];
    if (decimals === undefined) continue;
    const money = (pool.moneyRaw / 10 ** MONEY_DECIMALS[(SOLANA_SELL_MONEY as Record<string, keyof typeof MONEY_DECIMALS>)[pool.money]!]) * usd[pool.money]!;
    const plain = PLAIN.has(SOLANA_POOL_PROGRAMS[pool.program]?.name ?? "") && pool.tokenRaw > 0 ? money / (pool.tokenRaw / 10 ** decimals) : null;
    const priceUsd = listed.get(pool.address) ?? plain;
    if (priceUsd && Number.isFinite(priceUsd) && money > (deepest.get(pool.token)?.money ?? 0)) deepest.set(pool.token, { money, priceUsd });
  }
  return new Map(mints.map((mint) => [mint, { symbol: tokens[mint]?.[0] ?? null, priceUsd: deepest.get(mint)?.priceUsd ?? null }]));
}
