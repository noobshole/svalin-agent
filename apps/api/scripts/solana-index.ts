/**
 * Builds the Svalin Index for Solana and the sell check's map of pools:
 *
 *   pnpm --filter @svalin-agent/api run index:solana [data-dir]
 *
 * Meteora's, Raydium's and Orca's lists and Solana itself say where the pools are; what they hold is
 * read from their own accounts on Solana. PumpSwap has no list and about 290,000 pools that could hold money, so all of it
 * is looked through once a day (about half an hour on Solana's public node) and only the known pools are
 * read again in between. Pools stay known from build to build, so a list that does not answer
 * leaves out new pools only and lowers no grade.
 *
 * Writes to data-dir: solana-token-index.json (the grades), pools/00.json to ff.json (the map), and
 * state/ (known pools, the backing of the last 24 hours), which the next build starts from.
 *
 * SOLANA_INDEX_RPC_URL: a Solana RPC that may search PumpSwap (Helius's plain search refuses to).
 * SOLANA_INDEX_CALLS_PER_SECOND and SOLANA_INDEX_SEARCHES_PER_SECOND: its pace, by default what the public
 * node allows. SOLANA_INDEX_PUMPSWAP=all or known overrides the daily pass.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import type { SellMoney } from "@svalin-agent/shared";
import { SOLANA_SELL_MONEY } from "@svalin-agent/shared";

import { editionAnomaly } from "../src/ratings/edition-guard.js";
import { recordBacking, type BackingHistory } from "../src/ratings/near-tokens.js";
import { readUrl } from "../src/ratings/read-url.js";
import { MAP_POOL_USD, backingOf, idlePools, mapParts, moneyUsd, rateSolanaTokens, rememberPools, tokensToKeep, type KnownPool, type SolanaTokenIndex } from "../src/ratings/solana-index.js";
import { BulkSolana, LISTS, PUMPSWAP, SMALL_EXCHANGES, exchangePools, locate, pumpSwapPools, readBalances, readList, type FoundPool, type ListedFacts, type MoneyPool } from "../src/ratings/solana-pools.js";
import { readTokenFacts, tokenPrices } from "../src/ratings/solana-token-facts.js";
import { ExchangePools } from "../src/sell/exchange-pools.js";
import { MAP_SPEAKS_FOR_S } from "../src/sell/pool-map.js";
import { HeliusPortfolioSource } from "../src/sources/helius-source.js";

const RPC_URL = process.env.SOLANA_INDEX_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const DATA_DIR = resolve(process.argv[2] ?? "index-out/solana");
const STATE_FILE = resolve(DATA_DIR, "state/pools.json.gz");
const HISTORY_FILE = resolve(DATA_DIR, "state/history.json.gz");
const INDEX_FILE = resolve(DATA_DIR, "solana-token-index.json");
/** PumpSwap is looked through again when the last time was this long ago: under a day, with room for a late build. */
const PUMPSWAP_EVERY_S = 20 * 60 * 60;

/** What one build leaves for the next. `read` says when each exchange was last looked through whole. */
type State = { at: number; read: Record<string, number>; pools: KnownPool[] };

const started = Date.now();
const at = Math.floor(started / 1000);
const say = (text: string) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(5)} s  ${text}`);
const readGz = <T>(file: string): T | null => (existsSync(file) ? (JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as T) : null);
/** Written beside the old file and then put in its place, so a build that is cut off leaves whole files. */
function write(file: string, content: string | Uint8Array) {
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(`${file}.new`, content);
  renameSync(`${file}.new`, file);
}
const getJson = async (url: string): Promise<unknown> => {
  const response = await readUrl(url, { headers: { Accept: "application/json" } }, { timeoutMs: 40_000 });
  if (!response.ok) throw new Error(`${new URL(url).host} returned ${response.status}`);
  return response.json();
};

const state = readGz<State>(STATE_FILE);
const history = readGz<BackingHistory>(HISTORY_FILE);
const solana = new BulkSolana(RPC_URL, Number(process.env.SOLANA_INDEX_CALLS_PER_SECOND) || undefined, Number(process.env.SOLANA_INDEX_SEARCHES_PER_SECOND) || undefined);
const prices: Record<SellMoney, number> = await new ExchangePools(new HeliusPortfolioSource(RPC_URL)).moneyPrices();
const usd = Object.fromEntries(Object.entries(SOLANA_SELL_MONEY).map(([mint, money]) => [mint, prices[money]]));
const read: Record<string, number> = { ...state?.read };
say(`SOL is $${prices.SOL.toFixed(2)}; ${state?.pools.length ?? 0} pools known from ${state ? new Date(state.at * 1000).toISOString() : "no earlier build"}`);

/** One exchange read whole, or null when it could not be. The first build needs all of them; later ones know where most pools are. */
async function whole<T>(name: string, programs: readonly string[], job: Promise<T>): Promise<T | null> {
  try {
    const answer = await job;
    for (const program of programs) read[program] = at;
    return answer;
  } catch (error) {
    if (!state) throw error;
    console.error(`${name} could not be read, so its known pools are used: ${String(error).slice(0, 160)}`);
    return null;
  }
}

const passPumpSwap = process.env.SOLANA_INDEX_PUMPSWAP === "all" || (process.env.SOLANA_INDEX_PUMPSWAP !== "known" && at - (read[PUMPSWAP] ?? 0) >= PUMPSWAP_EVERY_S);
const [listed, small, pump] = await Promise.all([
  Promise.all(LISTS.map((list) => whole(list.name, [list.name], readList(list, usd, getJson)).then((pools) => (say(`${list.name}: ${pools?.length ?? "not read"} listed pools with money`), pools ?? [])))).then((lists) => lists.flat()),
  Promise.all(SMALL_EXCHANGES.map((program) => whole(program, [program], exchangePools(solana, program)))).then((pools) => pools.flatMap((found) => found ?? [])),
  passPumpSwap ? whole("PumpSwap", [PUMPSWAP], pumpSwapPools(solana).then((pools) => (say(`PumpSwap: ${pools.length} pools with their balances`), pools))) : null,
]);
say(`${small.length} pools on the smaller exchanges, ${solana.calls} calls to Solana so far`);

// Which tokens have enough money: by the lists' word and PumpSwap's own balances for now.
const known = new Map((state?.pools ?? []).map((pool) => [pool.address, pool]));
const onChain: FoundPool[] = [...small, ...(pump ?? [])].filter((pool) => !known.has(pool.address));
const claims: { pool: MoneyPool | ListedFacts; usd: number }[] = [
  ...listed.filter((pool) => !known.has(pool.address)).map((pool) => ({ pool, usd: pool.listedMoney * usd[pool.money]! })),
  ...[...onChain, ...known.values()].map((pool) => ({ pool, usd: moneyUsd(pool.money, pool.moneyRaw, prices) })),
];
const claimed = new Map<string, number>();
for (const { pool, usd: money } of claims) claimed.set(pool.token, (claimed.get(pool.token) ?? 0) + money);
const knownTokens = new Set([...known.values()].map((pool) => pool.token));
const candidates = tokensToKeep(claimed, knownTokens);
const wanted = claims.filter(({ pool, usd: money }) => (candidates.has(pool.token) || knownTokens.has(pool.token)) && money >= MAP_POOL_USD).map(({ pool }) => pool);
const toLocate = wanted.filter((pool): pool is ListedFacts => !("program" in pool));
const located = await locate(solana, toLocate);
const pools = [...wanted.filter((pool): pool is MoneyPool => "program" in pool), ...located];
say(`${candidates.size} tokens to look into, ${pools.length} pools (${toLocate.length - located.length} listed ones are not on Solana as listed)`);

// What those pools hold, both sides read in the same call.
const balances = await readBalances(solana, pools);
const created = new Map(listed.filter((pool) => pool.createdAt !== null).map((pool) => [pool.address, Math.floor(pool.createdAt! / 1000)]));
const remembered = rememberPools(state, balances, at, created);
const keep = tokensToKeep(backingOf(remembered, prices), knownTokens);
const kept = remembered.filter((pool) => keep.has(pool.token));
const backing = backingOf(kept, prices);
const nextHistory = recordBacking(history ?? {}, backing, started, true);
say(`${balances.length} pools read, ${keep.size} tokens on the map`);

// Names and prices, for the tokens the Index shows.
const listedNames = new Map(listed.filter((pool) => pool.symbol).map((pool) => [pool.token, pool.symbol!]));
const shown = [...backing].filter(([, money]) => money >= 3_000).map(([token]) => token);
const tokens = await readTokenFacts(solana, shown, listedNames);
const facts = tokenPrices(shown, balances, tokens, new Map(listed.map((pool) => [pool.address, pool.priceUsd])), usd);
const index = rateSolanaTokens(backing, backingOf(idlePools(kept, at), prices), nextHistory, facts, prices, new Date(started));

const previous = existsSync(INDEX_FILE) ? (JSON.parse(readFileSync(INDEX_FILE, "utf8")) as SolanaTokenIndex) : null;
const wrong = previous ? editionAnomaly(previous, index, () => false) : null;
if (wrong && process.env.SOLANA_INDEX_ACCEPT !== "1") {
  console.error(`REFUSED: ${wrong}. The files stay as they were; run again with SOLANA_INDEX_ACCEPT=1 if it is right.`);
  process.exit(1);
}

const parts = mapParts(kept, prices, at, read);
for (const [name, part] of parts) write(resolve(DATA_DIR, `pools/${name}.json`), JSON.stringify(part));
write(INDEX_FILE, JSON.stringify(index));
write(HISTORY_FILE, gzipSync(JSON.stringify(nextHistory)));
write(STATE_FILE, gzipSync(JSON.stringify({ at, read, pools: kept } satisfies State)));
const largest = Math.max(...[...parts.values()].map((part) => JSON.stringify(part).length));
say(`${index.rows.length} tokens graded: ${Object.entries(index.counts).map(([grade, count]) => `${grade} ${count}`).join(", ")}`);
say(`map: ${kept.length} pools of ${keep.size} tokens, largest part ${Math.round(largest / 1024)} KB; ${solana.calls} calls to Solana, ${solana.refused} tried again`);
const unread = [...LISTS.map((list) => list.name), PUMPSWAP, ...SMALL_EXCHANGES].filter((name) => at - (read[name] ?? 0) > MAP_SPEAKS_FOR_S);
if (unread.length > 0) console.error(`Not looked through for a day, so sell checks still search there: ${unread.join(", ")}`);
