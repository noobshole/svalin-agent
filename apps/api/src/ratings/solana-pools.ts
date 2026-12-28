/**
 * Every Solana pool that holds real money, for the Solana Index and the sell check's map of pools.
 * Meteora, Raydium and Orca publish lists that say where their pools are; PumpSwap and the smaller
 * exchanges publish none, so theirs are read from Solana whole. What a pool holds always comes from
 * its own accounts on Solana, never from a list.
 *
 * For the Index build only: a whole pass is thousands of calls, far more than one Worker request may make.
 */
import { SOLANA_POOL_PROGRAMS } from "@svalin-agent/chain-config";
import { SOLANA_SELL_MONEY } from "@svalin-agent/shared";

import { Pace } from "../lib/fetch.js";
import { meteoraPool, orcaPool, raydiumPool, type Listed } from "../sell/exchange-pools.js";
import { ADDRESS_BYTES, addressAt } from "../sell/vaults.js";

export const PUMPSWAP = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
/** Meteora DLMM Pro, ZeroFi, Byreal, PancakeSwap and Orca's first pools: small enough for one search per kind of money. */
export const SMALL_EXCHANGES = [
  "dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n",
  "ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY",
  "REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2",
  "HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq",
  "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP",
];
const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const MONEY = Object.keys(SOLANA_SELL_MONEY);

/** Pools listed under this, both sides together, are not read. */
const LISTED_FLOOR_USD = 2_000;
/** Raydium lists over 100,000 dead pools at $2,000 to $3,000 (28 December 2026), so its floor is higher: half of it is still too little for any grade. */
const RAYDIUM_FLOOR_USD = 3_000;
/**
 * PumpSwap records each pool's share supply, about the root of its two balances in raw units. Under this
 * there is no money in it: 99% of the pools opened with SOL first are such shells (28 December 2026).
 */
const PUMPSWAP_LEAST_SHARES = 1_000_000;
const ACCOUNTS_PER_CALL = 100;
/** The start of a token account: its mint, its owner and its amount. */
const VAULT_BYTES = 72;

type FetchLike = typeof fetch;
type RawAccount = { owner: string; data: [string, string] };

/** A pool of one token with money: where it is and which two accounts hold its two sides. */
export type MoneyPool = { address: string; program: string; token: string; money: string; tokenVault: string; moneyVault: string };
/** A pool found on Solana, with what its money account held at that moment. */
export type FoundPool = MoneyPool & { moneyRaw: number };
/** What a list adds that Solana does not say. None of it is part of a grade. */
export type ListedFacts = { address: string; token: string; money: string; listedMoney: number; symbol: string | null; priceUsd: number | null; volume24hUsd: number; createdAt: number | null };

/** Solana's public node answers 10 pool searches in 10 seconds and 40 calls of any other kind (its own headers, 28 December 2026). */
const CALLS_PER_SECOND = 3.5;
const SEARCHES_PER_SECOND = 0.9;

/** One kind of call: its pace, and how many times in a row the node has turned it down. */
type Line = { pace: Pace; refusals: number };

/**
 * Solana for bulk reading: calls started at an even pace, and each tried again until it is answered.
 * After a refusal every call of that kind waits, for as long as the node asks: going on would only be
 * refused too. A call that is never answered throws: an edition with holes would lower grades for no reason.
 */
export class BulkSolana {
  /** The node counts each kind of call apart, so searches and the rest go on side by side. */
  private readonly searches: Line;
  private readonly others: Line;
  calls = 0;
  refused = 0;

  constructor(
    private readonly url: string,
    perSecond = CALLS_PER_SECOND,
    searchesPerSecond = SEARCHES_PER_SECOND,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly attempts = 8,
  ) {
    this.searches = { pace: new Pace(searchesPerSecond), refusals: 0 };
    this.others = { pace: new Pace(perSecond), refusals: 0 };
  }

  /** Accounts in the order asked for, null for one that does not exist. */
  async accounts(addresses: string[], slice: { offset: number; length: number }): Promise<(RawAccount | null)[]> {
    const parts = Array.from({ length: Math.ceil(addresses.length / ACCOUNTS_PER_CALL) }, (_, index) => addresses.slice(index * ACCOUNTS_PER_CALL, (index + 1) * ACCOUNTS_PER_CALL));
    const read = await inTurns(parts, 6, async (part) => {
      const answer = await this.call<{ value?: (RawAccount | null)[] }>("getMultipleAccounts", [part, { encoding: "base64", dataSlice: slice, commitment: "confirmed" }], ({ value }) => Array.isArray(value) && value.length === part.length);
      return answer.value!;
    });
    return read.flat();
  }

  /** Accounts parsed by the node, for mints. */
  async parsed<T>(addresses: string[]): Promise<(T | null)[]> {
    const parts = Array.from({ length: Math.ceil(addresses.length / ACCOUNTS_PER_CALL) }, (_, index) => addresses.slice(index * ACCOUNTS_PER_CALL, (index + 1) * ACCOUNTS_PER_CALL));
    const read = await inTurns(parts, 6, async (part) => {
      const answer = await this.call<{ value?: (T | null)[] }>("getMultipleAccounts", [part, { encoding: "jsonParsed", commitment: "confirmed" }], ({ value }) => Array.isArray(value) && value.length === part.length);
      return answer.value!;
    });
    return read.flat();
  }

  /** Every account of a program that has these addresses, or first bytes, at these places. */
  async search(program: string, filters: { offset: number; bytes: string }[], slice: { offset: number; length: number }): Promise<{ pubkey: string; account: RawAccount }[]> {
    return this.call("getProgramAccounts", [program, { encoding: "base64", commitment: "confirmed", dataSlice: slice, filters: filters.map((memcmp) => ({ memcmp })) }], Array.isArray);
  }

  private async call<T>(method: string, params: unknown[], whole: (result: T) => boolean): Promise<T> {
    let why = "";
    const line = method === "getProgramAccounts" ? this.searches : this.others;
    // Counted for all calls of a kind together: when the node is down, each finding that out in turn takes many minutes.
    for (let attempt = 1, before = 0; attempt <= this.attempts && before < this.attempts; attempt += 1) {
      await line.pace.turn();
      before = line.refusals;
      this.calls += 1;
      let askedToWaitS = 0;
      try {
        const response = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: AbortSignal.timeout(60_000),
        });
        askedToWaitS = Number(response.headers.get("retry-after")) || 0;
        const body = response.ok ? ((await response.json()) as { result?: T; error?: { message?: string } }) : null;
        if (body?.result !== undefined && body.result !== null && whole(body.result)) {
          line.refusals = 0;
          return body.result;
        }
        why = body?.error?.message ?? (body ? "a short answer" : `status ${response.status}`);
      } catch (error) {
        why = String(error);
      }
      this.refused += 1;
      // Calls that were already under way when the first was refused are the same refusal.
      if (line.refusals === before) line.refusals += 1;
      before = line.refusals;
      line.pace.rest(1_000 * Math.max(Math.min(askedToWaitS, 60), 2 ** Math.min(Math.max(attempt, line.refusals), 5)));
    }
    throw new Error(`Solana did not answer ${method}: ${why.slice(0, 120)}`);
  }
}

/** Runs the jobs a few at a time and gives their answers in order. Once one fails, no other is started. */
export async function inTurns<T, R>(jobs: readonly T[], atOnce: number, run: (job: T, index: number) => Promise<R>): Promise<R[]> {
  const answers = new Array<R>(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      try {
        answers[index] = await run(jobs[index]!, index);
      } catch (error) {
        next = jobs.length;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, jobs.length) }, worker));
  return answers;
}

/* ------------------------------- the lists ------------------------------- */

/** One list, read page by page until its pools are too small. */
type Pages = { name: string; floorUsd: number; url: (page: number, cursor: string | null) => string; rows: (body: unknown) => unknown[] | undefined; cursor?: (body: unknown) => string | null; read: (row: unknown) => Listed | null };

const PAGE = 1_000;
const field = (body: unknown, name: string): unknown => (body as Record<string, unknown> | null)?.[name];
const rowsOf = (body: unknown): unknown[] | undefined => {
  const data = field(body, "data");
  const rows = Array.isArray(data) ? data : field(data, "data");
  return Array.isArray(rows) ? rows : undefined;
};
const meteora = (host: string, dex: string): Pages => ({
  name: dex,
  floorUsd: LISTED_FLOOR_USD,
  url: (page) => `https://${host}/pools?page=${page}&page_size=${PAGE}&sort_by=tvl:desc&filter_by=${encodeURIComponent(`tvl>=${LISTED_FLOOR_USD}`)}`,
  rows: rowsOf,
  read: (row) => meteoraPool(dex, row as Parameters<typeof meteoraPool>[1]),
});
export const LISTS: readonly Pages[] = [
  meteora("dlmm.datapi.meteora.ag", "meteora"),
  meteora("damm-v2.datapi.meteora.ag", "meteora-damm-v2"),
  {
    name: "raydium",
    floorUsd: RAYDIUM_FLOOR_USD,
    url: (page) => `https://api-v3.raydium.io/pools/info/list?poolType=all&poolSortField=liquidity&sortType=desc&pageSize=${PAGE}&page=${page}`,
    rows: rowsOf,
    read: (row) => raydiumPool(row as Parameters<typeof raydiumPool>[0]),
  },
  {
    name: "orca",
    floorUsd: LISTED_FLOOR_USD,
    url: (_, cursor) => `https://api.orca.so/v2/solana/pools?size=${PAGE}&sortBy=tvl&sortDirection=desc&minTvl=${LISTED_FLOOR_USD}${cursor ? `&next=${encodeURIComponent(cursor)}` : ""}`,
    rows: rowsOf,
    cursor: (body) => {
      const next = field(field(field(body, "meta"), "cursor"), "next");
      return typeof next === "string" && next ? next : null;
    },
    read: (row) => orcaPool(row as Parameters<typeof orcaPool>[0]),
  },
];

/** The pools of one list that hold a token on one side and money on the other. Throws when a page cannot be read. */
export async function readList(list: Pages, usd: Readonly<Record<string, number>>, getJson: (url: string) => Promise<unknown>, mostPages = 100): Promise<ListedFacts[]> {
  const found = new Map<string, ListedFacts>();
  let cursor: string | null = null;
  for (let page = 1; page <= mostPages; page += 1) {
    const body = await getJson(list.url(page, cursor));
    const rows = list.rows(body);
    if (!rows) throw new Error(`${list.name} gave no list on page ${page}`);
    const pools = rows.map(list.read).filter((pool): pool is Listed => pool !== null);
    for (const pool of pools) {
      const facts = pool.reserveUsd >= list.floorUsd ? listedFacts(pool, usd) : null;
      if (facts) found.set(facts.address, facts);
    }
    cursor = list.cursor?.(body) ?? null;
    // One pool with a broken size can sit anywhere in a page (Meteora's, 28 December 2026), so only a whole page under the floor ends the list.
    if (rows.length < PAGE || (list.cursor && !cursor) || pools.every((pool) => pool.reserveUsd < list.floorUsd)) return [...found.values()];
  }
  throw new Error(`${list.name} did not end after ${mostPages} pages`);
}

function listedFacts(pool: Listed, usd: Readonly<Record<string, number>>): ListedFacts | null {
  const { base, quote } = pool;
  if (base.mint in usd === quote.mint in usd) return null;
  const [token, money, price] = quote.mint in usd ? [base, quote, pool.price] : [quote, base, pool.price ? 1 / pool.price : null];
  return {
    address: pool.address,
    token: token.mint,
    money: money.mint,
    listedMoney: money.balance ?? 0,
    symbol: token.symbol,
    priceUsd: price === null ? null : price * usd[money.mint]!,
    volume24hUsd: pool.volume24hUsd,
    createdAt: pool.createdAt ? Date.parse(pool.createdAt) : null,
  };
}

/* ----------------------------- read from Solana ----------------------------- */

/** One byte in base58: a search for it at the start of an address finds 1 in 256 of them. */
export function oneByte(byte: number): string {
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  return byte >= 58 ? digits[Math.floor(byte / 58)]! + digits[byte % 58]! : digits[byte]!;
}

/** A pool account that names money on one side only, by its program's places. */
export function moneyPool(address: string, program: string, bytes: Uint8Array): MoneyPool | null {
  const { vaults, mints } = SOLANA_POOL_PROGRAMS[program] ?? {};
  if (!vaults || mints?.length !== 2 || bytes.length < Math.max(...vaults, ...mints) + ADDRESS_BYTES) return null;
  const [base, quote] = [addressAt(bytes, mints[0]!), addressAt(bytes, mints[1]!)];
  const baseIsMoney = MONEY.includes(base);
  if (baseIsMoney === MONEY.includes(quote)) return null;
  const [baseVault, quoteVault] = [addressAt(bytes, vaults[0]), addressAt(bytes, vaults[1])];
  return baseIsMoney
    ? { address, program, token: quote, money: base, tokenVault: quoteVault, moneyVault: baseVault }
    : { address, program, token: base, money: quote, tokenVault: baseVault, moneyVault: quoteVault };
}

/**
 * Every PumpSwap pool that could hold money. A search may not return too much at once, so the ones paired
 * with SOL are asked for by the first byte of their token's address, 256 searches for each side. What the
 * pools of one search hold is read while the next one waits its turn: there are about 290,000.
 */
export async function pumpSwapPools(solana: BulkSolana, slices: readonly number[] = Array.from({ length: 256 }, (_, byte) => byte)): Promise<FoundPool[]> {
  const { mints, size } = SOLANA_POOL_PROGRAMS[PUMPSWAP]!;
  const [base, quote] = mints as readonly number[];
  const [sol, ...others] = MONEY;
  const jobs = [
    ...slices.flatMap((byte) => [
      [{ offset: quote!, bytes: sol! }, { offset: base!, bytes: oneByte(byte) }],
      [{ offset: base!, bytes: sol! }, { offset: quote!, bytes: oneByte(byte) }],
    ]),
    ...others.flatMap((money) => [[{ offset: quote!, bytes: money }], [{ offset: base!, bytes: money }]]),
  ];
  const length = size! + 8;
  const found = await inTurns(jobs, 4, async (filters) => {
    const pools = (await solana.search(PUMPSWAP, filters, { offset: 0, length })).flatMap(({ pubkey, account }) => {
      const bytes = Buffer.from(account.data[0], "base64");
      if (bytes.length < length || bytes.readBigUInt64LE(size!) < BigInt(PUMPSWAP_LEAST_SHARES)) return [];
      return moneyPool(pubkey, PUMPSWAP, bytes) ?? [];
    });
    return withMoney(solana, pools);
  });
  return found.flat();
}

/** Every pool of one smaller exchange that is paired with money. */
export async function exchangePools(solana: BulkSolana, program: string): Promise<FoundPool[]> {
  const { mints = [], vaults } = SOLANA_POOL_PROGRAMS[program]!;
  const length = Math.max(...mints, ...vaults!) + ADDRESS_BYTES;
  const jobs = MONEY.flatMap((money) => mints.map((offset) => ({ offset, bytes: money })));
  const found = await inTurns(jobs, 2, (filter) => solana.search(program, [filter], { offset: 0, length }));
  const pools = found.flat().flatMap(({ pubkey, account }) => moneyPool(pubkey, program, Buffer.from(account.data[0], "base64")) ?? []);
  return withMoney(solana, [...new Map(pools.map((pool) => [pool.address, pool])).values()]);
}

const withMoney = async (solana: BulkSolana, pools: MoneyPool[]): Promise<FoundPool[]> => {
  const held = await moneyHeld(solana, pools);
  return pools.map((pool, index) => ({ ...pool, moneyRaw: held[index]! }));
};

/**
 * Where listed pools keep their two sides, from their own accounts on Solana. A listed pool that is gone,
 * or belongs to a program Svalin cannot read, is left out.
 */
export async function locate(solana: BulkSolana, listed: ListedFacts[]): Promise<MoneyPool[]> {
  const length = Math.max(...Object.values(SOLANA_POOL_PROGRAMS).flatMap(({ vaults }) => vaults ?? [])) + ADDRESS_BYTES;
  const accounts = await solana.accounts(listed.map((pool) => pool.address), { offset: 0, length });
  const located = listed.flatMap((pool, index) => {
    const account = accounts[index];
    const vaults = account && Object.hasOwn(SOLANA_POOL_PROGRAMS, account.owner) ? SOLANA_POOL_PROGRAMS[account.owner]!.vaults : null;
    if (!vaults) return [];
    const bytes = Buffer.from(account!.data[0], "base64");
    if (bytes.length < Math.max(...vaults) + ADDRESS_BYTES) return [];
    // Which of the two holds the money is settled when their balances are read.
    return [{ address: pool.address, program: account!.owner, token: pool.token, money: pool.money, tokenVault: addressAt(bytes, vaults[0]), moneyVault: addressAt(bytes, vaults[1]) }];
  });
  return located;
}

/** A pool with what its two accounts hold now, in raw units. */
export type PoolBalance = MoneyPool & { tokenRaw: number; moneyRaw: number };

/** What a token account holds: null when it is gone or is not a token account. */
export function vaultAmount(account: RawAccount | null): { mint: string; raw: number } | null {
  if (!account || !TOKEN_PROGRAMS.has(account.owner)) return null;
  const bytes = Buffer.from(account.data[0], "base64");
  return bytes.length < VAULT_BYTES ? null : { mint: addressAt(bytes, 0), raw: Number(bytes.readBigUInt64LE(64)) };
}

/** What only the money side of each pool holds, in raw units: enough to choose which pools to read whole. */
export async function moneyHeld(solana: BulkSolana, pools: MoneyPool[]): Promise<number[]> {
  const accounts = await solana.accounts(pools.map((pool) => pool.moneyVault), { offset: 64, length: 8 });
  return accounts.map((account) => (account && TOKEN_PROGRAMS.has(account.owner) ? Number(Buffer.from(account.data[0], "base64").readBigUInt64LE(0)) : 0));
}

/**
 * What the pools hold. Each side must be the token it is said to be: a pool whose accounts hold anything
 * else is left out, and so is one that shares an account with another pool, so no money is counted twice.
 */
export async function readBalances(solana: BulkSolana, pools: MoneyPool[]): Promise<PoolBalance[]> {
  const accounts = await solana.accounts(pools.flatMap((pool) => [pool.tokenVault, pool.moneyVault]), { offset: 0, length: VAULT_BYTES });
  const counted = new Set<string>();
  return pools.flatMap((pool, index) => {
    const [first, second] = [vaultAmount(accounts[index * 2]!), vaultAmount(accounts[index * 2 + 1]!)];
    if (!first || !second || counted.has(pool.tokenVault) || counted.has(pool.moneyVault)) return [];
    const straight = first.mint === pool.token && second.mint === pool.money;
    if (!straight && !(second.mint === pool.token && first.mint === pool.money)) return [];
    counted.add(pool.tokenVault).add(pool.moneyVault);
    return [
      straight
        ? { ...pool, tokenRaw: first.raw, moneyRaw: second.raw }
        : { ...pool, tokenVault: pool.moneyVault, moneyVault: pool.tokenVault, tokenRaw: second.raw, moneyRaw: first.raw },
    ];
  });
}
