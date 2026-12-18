// Builds src/solana-issuers.ts: the Solana tokens CoinGecko lists under a known issuer of tokenized
// assets, and the keys that hold each issuer's powers, read from every mint on Solana.
//
//   COINGECKO_API_KEY=... node packages/chain-config/scripts/solana-issuers.mjs
//
// Run by hand to add new tokens. A token is kept only when CoinGecko lists it under exactly one of the
// issuers below; the sell check then also asks that every power on its mint is held by one of that
// issuer's keys, so a token whose keys changed falls back to the plain rules.
import { writeFileSync } from "node:fs";

const API = "https://pro-api.coingecko.com/api/v3";
const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const key = process.env.COINGECKO_API_KEY;
if (!key) throw new Error("Set COINGECKO_API_KEY");

/** Issuers, each by the CoinGecko category that lists its tokens. */
const ISSUERS = [
  { name: "xStocks", category: "xstocks-ecosystem" },
  { name: "Backpack Securities", category: "backpack-securities-ecosystem" },
  { name: "PreStocks", category: "prestocks-ecosystem" },
  { name: "Ondo", category: "ondo-tokenized-assets" },
  { name: "Paxos", category: "paxos-ecosystem" },
  { name: "Securitize", category: "securitize-ecosystem" },
  { name: "Tessera", category: "tessera-tokenized-pre-ipo-assets" },
  { name: "Remora Markets", category: "remora-markets-tokenized-rstocks" },
  { name: "Republic", category: "republic-tokenized-pre-ipo-assets" },
];

/** What kind of asset a token is, from its other CoinGecko categories; the first that matches wins. */
const KINDS = [
  ["pre-ipo", ["tokenized-pre-ipo-stocks", "prestocks-ecosystem", "tessera-tokenized-pre-ipo-assets", "republic-tokenized-pre-ipo-assets"]],
  ["fund", ["tokenized-exchange-traded-funds-etfs", "tokenized-closed-end-funds-cefs", "tokenized-exchange-traded-product-etps", "tokenized-commodity-exchange-traded-products-etps", "tokenized-treasuries", "tokenized-money-market-fund-mmfs", "tokenized-t-bills"]],
  ["stock", ["tokenized-stock"]],
  ["commodity", ["tokenized-commodities", "tokenized-gold", "tokenized-silver"]],
  ["stablecoin", ["fiat-backed-stablecoin", "yield-bearing-stablecoins", "usd-stablecoin", "stablecoins"]],
];

async function cg(path) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(API + path, { headers: { "x-cg-pro-api-key": key, accept: "application/json" } });
    if (response.ok) return response.json();
    if (response.status !== 429 || attempt === 3) throw new Error(`${path}: HTTP ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

async function idsIn(category) {
  const ids = new Set();
  for (let page = 1; page <= 10; page++) {
    const rows = await cg(`/coins/markets?vs_currency=usd&category=${category}&per_page=250&page=${page}`);
    for (const row of rows) ids.add(row.id);
    if (rows.length < 250) break;
  }
  return ids;
}

const names = new Map((await cg("/coins/categories/list")).map((row) => [row.category_id, row.name]));
const issuerOf = new Map();
const ambiguous = new Set();
for (const [index, issuer] of ISSUERS.entries()) {
  for (const id of await idsIn(issuer.category)) {
    if (issuerOf.has(id) && issuerOf.get(id) !== index) ambiguous.add(id);
    issuerOf.set(id, index);
  }
}
const kindOf = new Map();
for (const [kind, categories] of KINDS.toReversed()) for (const category of categories) for (const id of await idsIn(category)) kindOf.set(id, kind);

const tokens = [];
for (const coin of await cg("/coins/list?include_platform=true")) {
  const mint = coin.platforms?.solana;
  if (!mint || !issuerOf.has(coin.id) || ambiguous.has(coin.id)) continue;
  tokens.push({ id: coin.id, mint, issuer: issuerOf.get(coin.id), kind: kindOf.get(coin.id) ?? "asset" });
}

const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const kept = [];
for (let start = 0; start < tokens.length; start += 100) {
  const batch = tokens.slice(start, start + 100);
  const response = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [batch.map((token) => token.mint), { encoding: "jsonParsed" }] }),
  });
  const { result } = await response.json();
  result.value.forEach((account, offset) => {
    const info = account && TOKEN_PROGRAMS.has(account.owner) ? account.data?.parsed?.info : undefined;
    if (!info) return console.warn("not a mint, left out:", batch[offset].id, batch[offset].mint);
    const ext = Object.fromEntries((info.extensions ?? []).map((entry) => [entry.extension, entry.state ?? {}]));
    const holders = [info.mintAuthority, info.freezeAuthority, ext.permanentDelegate?.delegate, ext.pausableConfig?.authority, ext.transferHook?.authority, ext.transferFeeConfig?.transferFeeConfigAuthority];
    kept.push({ ...batch[offset], holders: holders.filter(Boolean) });
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
}

const issuers = ISSUERS.map((issuer, index) => {
  const own = kept.filter((token) => token.issuer === index);
  return { name: issuer.name, category: names.get(issuer.category) ?? issuer.category, keys: [...new Set(own.flatMap((token) => token.holders))].sort(), count: own.length };
});
const used = issuers.map((issuer, index) => [issuer, index]).filter(([issuer]) => issuer.count > 0);
const newIndex = new Map(used.map(([, index], position) => [index, position]));
const entries = kept.filter((token) => newIndex.has(token.issuer)).sort((a, b) => newIndex.get(a.issuer) - newIndex.get(b.issuer) || (a.mint < b.mint ? -1 : 1));

const lines = [
  "// Made by scripts/solana-issuers.mjs from CoinGecko's categories and the mints on Solana. Do not edit by hand.",
  `// ${new Date().toISOString().slice(0, 10)}: ${entries.length} tokens from ${used.length} issuers.`,
  'import type { IssuedKind, SolanaIssuer } from "./issuers.js";',
  "",
  "export const SOLANA_ISSUERS: readonly SolanaIssuer[] = [",
  ...used.map(([issuer]) => `  { name: ${JSON.stringify(issuer.name)}, category: ${JSON.stringify(issuer.category)}, keys: [${issuer.keys.map((k) => JSON.stringify(k)).join(", ")}] },`),
  "];",
  "",
  "/** Mint: [index in SOLANA_ISSUERS, kind]. */",
  "export const SOLANA_ISSUED_TOKENS: Readonly<Record<string, readonly [number, IssuedKind]>> = {",
  ...entries.map((token) => `  ${JSON.stringify(token.mint)}: [${newIndex.get(token.issuer)}, ${JSON.stringify(token.kind)}],`),
  "};",
  "",
];
writeFileSync(new URL("../src/solana-issuers.ts", import.meta.url), lines.join("\n"));
for (const [issuer] of used) console.log(issuer.name.padEnd(20), String(issuer.count).padStart(4), "tokens,", issuer.keys.length, "keys");
if (ambiguous.size) console.log("left out, listed under two issuers:", [...ambiguous].join(", "));
