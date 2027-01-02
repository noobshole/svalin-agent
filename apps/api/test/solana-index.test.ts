import { afterEach, describe, expect, it, vi } from "vitest";

import { editionAnomaly } from "../src/ratings/edition-guard.js";
import { recordBacking, type BackingHistory } from "../src/ratings/near-tokens.js";
import { backingOf, moneyByUse, moneyUsd, rateSolanaTokens, rememberPools, tokensToKeep, type TokenMoney } from "../src/ratings/solana-index.js";
import { BulkSolana, LISTS, PUMPSWAP, SMALL_EXCHANGES, exchangePools, inTurns, locate, moneyHeld, oneByte, pumpSwapPools, readBalances, readList, type MoneyPool } from "../src/ratings/solana-pools.js";
import { readTokenFacts, tokenPrices } from "../src/ratings/solana-token-facts.js";
import { addressBytes, programAddress } from "../src/sell/program-address.js";
import { NOW, PROGRAM, SOL, TOKEN, USDC, bytesOf, fake } from "./solana-world.js";

const PRICES = { SOL: 60, USDC: 1, USDT: 1 };
const USD = { [SOL]: 60, [USDC]: 1 };
const HOUR = 3_600_000;
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const FAKE_USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYC".replace(/C$/, "D");

const account = (owner: string, bytes: Uint8Array) => ({ owner, data: [Buffer.from(bytes).toString("base64"), "base64"] as [string, string] });
const amount = (raw: number | bigint) => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(raw), true);
  return bytes;
};
const vault = (mint: string, raw: number) => account(SPL, bytesOf([[0, mint], [32, fake(1)], [64, amount(raw)]], 165));
type Node = (method: string, params: [string | string[], { dataSlice?: { offset: number; length: number }; filters?: { memcmp: { offset: number; bytes: string } }[] }]) => unknown;
/** A bulk reader on a pretend node, which cuts each account as asked. */
function solana(accounts: Record<string, ReturnType<typeof account>>, answer: Node = () => undefined, attempts = 3) {
  const cut = (entry: ReturnType<typeof account> | undefined, slice?: { offset: number; length: number }) => (entry ? account(entry.owner, Buffer.from(entry.data[0], "base64").subarray(slice?.offset ?? 0, slice ? slice.offset + slice.length : undefined)) : null);
  const asked: string[] = [];
  const fetchImpl = (async (_: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: Parameters<Node>[1] };
    asked.push(method);
    const special = answer(method, params);
    if (special instanceof Response) return special;
    if (special !== undefined) return Response.json({ result: special });
    if (method === "getMultipleAccounts") return Response.json({ result: { value: (params[0] as string[]).map((address) => cut(accounts[address], params[1].dataSlice)) } });
    return Response.json({
      result: Object.entries(accounts)
        .filter(([, entry]) => entry.owner === params[0] && params[1].filters!.every(({ memcmp }) => Buffer.from(entry.data[0], "base64").subarray(memcmp.offset).indexOf(Buffer.from(bytesOfBase58(memcmp.bytes))) === 0))
        .map(([pubkey, entry]) => ({ pubkey, account: cut(entry, params[1].dataSlice) })),
    });
  }) as unknown as typeof fetch;
  return { asked, reader: new BulkSolana("https://rpc.example", 1e6, 1e6, fetchImpl, attempts) };
}
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** An address, or a single byte as a search names it. */
const bytesOfBase58 = (text: string) => (text.length > 2 ? addressBytes(text) : Uint8Array.of([...text].reduce((sum, char) => sum * 58 + DIGITS.indexOf(char), 0)));

/** A PumpSwap pool account of these two tokens. */
const pumpSwap = (base: string, quote: string, n: number, shares = 1e12) => account(PUMPSWAP, bytesOf([[43, base], [75, quote], [139, fake(n)], [171, fake(n + 1)], [203, amount(shares)]], 211));
const pool = (n: number, extra: Partial<MoneyPool> = {}): MoneyPool => ({ address: fake(n), program: PROGRAM.raydium, token: TOKEN, money: SOL, tokenVault: fake(n + 1), moneyVault: fake(n + 2), ...extra });

describe("reading every pool from Solana", () => {
  afterEach(() => void vi.useRealTimers());

  it("finds PumpSwap's pools with money whichever side it is on, and skips empty shells and pools without money", async () => {
    const first = addressBytes(TOKEN)[0]!;
    const { reader, asked } = solana({
      [fake(1)]: pumpSwap(TOKEN, SOL, 100),
      [fake(2)]: pumpSwap(SOL, TOKEN, 110),
      [fake(3)]: pumpSwap(TOKEN, SOL, 120, 100),
      [fake(4)]: pumpSwap(TOKEN, fake(900), 130),
      [fake(5)]: pumpSwap(TOKEN, USDC, 140),
      [fake(6)]: pumpSwap(SOL, USDC, 150),
      [fake(101)]: vault(SOL, 7e9),
      [fake(110)]: vault(SOL, 3e9),
      // The third pool's money account is gone.
    });
    const pools = await pumpSwapPools(reader, [first]);
    expect(pools.map((found) => found.address).sort()).toEqual([fake(1), fake(2), fake(5)].sort());
    expect(pools.find((found) => found.address === fake(2))).toMatchObject({ token: TOKEN, money: SOL, tokenVault: fake(111), moneyVault: fake(110) });
    expect(Object.fromEntries(pools.map((found) => [found.address, found.moneyRaw]))).toEqual({ [fake(1)]: 7e9, [fake(2)]: 3e9, [fake(5)]: 0 });
    expect(asked.filter((method) => method === "getProgramAccounts")).toHaveLength(2 + 4);
  });

  it("names every first byte once, the way Solana reads it", () => {
    const names = Array.from({ length: 256 }, (_, byte) => oneByte(byte));
    expect(new Set(names).size).toBe(256);
    names.forEach((name, byte) => expect([...bytesOfBase58(name)]).toEqual([byte]));
  });

  it("counts a pool only when its accounts hold the two tokens it is said to pair, and no account twice", async () => {
    const accounts = {
      [fake(11)]: vault(TOKEN, 5), [fake(12)]: vault(SOL, 7e9),
      // The other way around, as Raydium lists them.
      [fake(21)]: vault(SOL, 3e9), [fake(22)]: vault(TOKEN, 6),
      // Holds something else than money; is not a token account; is gone.
      [fake(31)]: vault(TOKEN, 5), [fake(32)]: vault(fake(900), 9e15),
      [fake(41)]: vault(TOKEN, 5), [fake(42)]: account(PUMPSWAP, bytesOf([[0, SOL], [64, amount(9e15)]], 165)),
      [fake(51)]: vault(TOKEN, 5),
    };
    const pools = [pool(10), pool(20), pool(30), pool(40), pool(50), pool(60, { tokenVault: fake(11), moneyVault: fake(12) }), pool(70, { tokenVault: fake(12), moneyVault: fake(12) })];
    const read = await readBalances(solana(accounts).reader, pools);
    expect(read.map(({ address, moneyRaw, tokenRaw, moneyVault }) => [address, moneyRaw, tokenRaw, moneyVault])).toEqual([[fake(10), 7e9, 5, fake(12)], [fake(20), 3e9, 6, fake(21)]]);
    expect(await moneyHeld(solana(accounts).reader, [pool(10), pool(40), pool(50)])).toEqual([7e9, 0, 0]);
  });

  it("locates a listed pool by its own account, and drops one that is gone or belongs to a stranger's program", async () => {
    const listed = [1, 2, 3].map((n) => ({ address: fake(n), token: TOKEN, money: SOL, listedMoney: 1, symbol: null, priceUsd: null, volume24hUsd: 0, createdAt: null }));
    const { reader } = solana({ [fake(1)]: account(PROGRAM.orca, bytesOf([[133, fake(7)], [213, fake(8)]], 653)), [fake(2)]: account(fake(999), bytesOf([[133, fake(7)]], 653)) });
    expect(await locate(reader, listed)).toMatchObject([{ address: fake(1), program: PROGRAM.orca, tokenVault: fake(7), moneyVault: fake(8) }]);
  });

  it("asks again when refused, cut short or answered with too little, and gives up loudly", async () => {
    vi.useFakeTimers({ now: NOW });
    let turn = 0;
    const at: number[] = [];
    const { reader } = solana({ [fake(12)]: vault(SOL, 7e9) }, () => (at.push((Date.now() - NOW) / 1000), [new Response("slow down", { status: 429, headers: { "retry-after": "10" } }), Response.json({ error: { message: "busy" } }), Response.json({ result: { value: [] } })][turn++]), 4);
    const held = moneyHeld(reader, [pool(10)]);
    await vi.runAllTimersAsync();
    expect(await held).toEqual([7e9]);
    // As long as the node asks for, and otherwise longer each time.
    expect(at.map(Math.round)).toEqual([0, 10, 14, 22]);
    expect(reader.refused).toBe(3);
    const never = moneyHeld(solana({}, () => new Response("no", { status: 429 })).reader, [pool(10)]).catch(String);
    await vi.runAllTimersAsync();
    expect(await never).toContain("Solana did not answer getMultipleAccounts: status 429");
  });

  it("holds every call back after one refusal, and never passes the public node's own limits", async () => {
    vi.useFakeTimers({ now: NOW });
    const seen: { search: boolean; at: number }[] = [];
    let until = 0;
    // As the node counts: 10 searches in 10 seconds, 40 other calls, and 10 seconds of rest once refused.
    const node = (async (_: string, init: RequestInit) => {
      const search = String(init.body).includes("getProgramAccounts");
      seen.push({ search, at: Date.now() });
      const recent = seen.filter((call) => call.search === search && call.at > Date.now() - 10_000).length;
      if (Date.now() < until || recent > (search ? 10 : 40)) return new Response("slow down", { status: 429, headers: { "retry-after": "10" } });
      return Response.json({ result: search ? [] : { value: [null] } });
    }) as unknown as typeof fetch;
    const reader = new BulkSolana("https://rpc.example", undefined, undefined, node);
    const work = Promise.all([pumpSwapPools(reader, Array.from({ length: 40 }, (_, byte) => byte)), inTurns(Array.from({ length: 200 }), 6, () => reader.accounts([fake(1)], { offset: 0, length: 0 }))]);
    await vi.runAllTimersAsync();
    await work;
    expect(reader.refused).toBe(0);
    expect(seen).toHaveLength(84 + 200);

    // Something else on this machine used the limit up: everything waits it out, and nothing is lost.
    seen.length = 0;
    until = Date.now() + 9_000;
    const again = pumpSwapPools(reader, [1, 2, 3, 4]);
    await vi.runAllTimersAsync();
    await again;
    expect(seen.length).toBeLessThanOrEqual(12 + 3);
  });

  it("gives up on a node that is down in minutes, and lets the other calls go on meanwhile", async () => {
    vi.useFakeTimers({ now: NOW });
    const start = Date.now();
    let searches = 0;
    const node = (async (_: string, init: RequestInit) => {
      if (!String(init.body).includes("getProgramAccounts")) return Response.json({ result: { value: [null] } });
      searches += 1;
      await new Promise((resume) => setTimeout(resume, 3_000));
      return new Response("slow down", { status: 429, headers: { "retry-after": "10" } });
    }) as unknown as typeof fetch;
    const reader = new BulkSolana("https://rpc.example", undefined, undefined, node);
    let gaveUp = 0;
    const lost = pumpSwapPools(reader, Array.from({ length: 40 }, (_, byte) => byte)).catch((error: unknown) => ((gaveUp = Date.now()), String(error)));
    let read = 0;
    const others = inTurns(Array.from({ length: 100 }), 6, () => reader.accounts([fake(1)], { offset: 0, length: 0 })).then(() => (read = Date.now()));
    await vi.runAllTimersAsync();
    await others;
    expect(await lost).toContain("status 429");
    expect(read - start).toBeLessThan(30_000);
    expect(gaveUp - start).toBeLessThan(4 * 60_000);
    // Whatever was waiting for its turn asks once more at most, and then nothing is left running.
    expect(searches).toBeLessThanOrEqual(8 * 4 + 4);
    expect(Date.now() - gaveUp).toBeLessThan(60_000);
  });

  it("gets through a minute and a half without answers and any number of single refusals", async () => {
    vi.useFakeTimers({ now: NOW });
    const start = Date.now();
    let asked = 0;
    const node = (async () => {
      asked += 1;
      await new Promise((resume) => setTimeout(resume, 3_000));
      const refused = Date.now() - start < 90_000 || asked % 5 === 0;
      return refused ? new Response("slow down", { status: 429, headers: { "retry-after": "10" } }) : Response.json({ result: [] });
    }) as unknown as typeof fetch;
    const reader = new BulkSolana("https://rpc.example", undefined, undefined, node);
    const pass = pumpSwapPools(reader, Array.from({ length: 40 }, (_, byte) => byte)).catch(String);
    await vi.runAllTimersAsync();
    expect(await pass).toEqual([]);
    expect(reader.refused).toBeGreaterThan(15);
  });

  it("looks through Orca's first pools, which Orca's own list leaves out", async () => {
    const old = PROGRAM["orca-old"];
    expect(SMALL_EXCHANGES).toContain(old);
    const { reader } = solana({ [fake(1)]: account(old, bytesOf([[35, fake(7)], [67, fake(8)], [131, TOKEN], [163, SOL]], 324)), [fake(8)]: vault(SOL, 5e9) });
    expect(await exchangePools(reader, old)).toEqual([{ address: fake(1), program: old, token: TOKEN, money: SOL, tokenVault: fake(7), moneyVault: fake(8), moneyRaw: 5e9 }]);
  });

  it("starts nothing more once one search has failed for good", async () => {
    const run: number[] = [];
    const jobs = inTurns(Array.from({ length: 50 }, (_, index) => index), 3, async (index) => {
      run.push(index);
      await new Promise((resume) => setTimeout(resume, 1));
      if (index === 4) throw new Error("no answer");
      return index;
    });
    await expect(jobs).rejects.toThrow("no answer");
    await new Promise((resume) => setTimeout(resume, 30));
    expect(run.length).toBeLessThanOrEqual(8);
    expect(await inTurns([3, 1, 2], 2, async (n, index) => [n, index])).toEqual([[3, 0], [1, 1], [2, 2]]);
  });
});

describe("reading an exchange's list", () => {
  const [meteora, , raydium, orca] = LISTS as [(typeof LISTS)[number], (typeof LISTS)[number], (typeof LISTS)[number], (typeof LISTS)[number]];
  const row = (n: number, tvl: number | undefined, extra = {}) => ({ address: fake(n), token_x: { address: TOKEN, symbol: "TKN" }, token_y: { address: SOL }, token_x_amount: 1, token_y_amount: 40, created_at: 1_700_000_000_000, tvl, current_price: 0.5, ...extra });

  it("reads on past one entry with a broken size, up to the page that is all too small", async () => {
    // Meteora, 28 December 2026: page 2 of 4 ended in an entry without a size, and 1,300 pools went missing.
    const full = (from: number, last: number | undefined) => Array.from({ length: 1_000 }, (_, index) => row(from + index, index === 999 ? last : 9_000));
    const pages = [full(0, 8_000), full(1_000, undefined), full(2_000, 5_000), Array.from({ length: 300 }, (_, index) => row(3_000 + index, 2_500))];
    const asked: string[] = [];
    const pools = await readList(meteora, USD, async (url) => (asked.push(url), { data: pages[asked.length - 1] ?? [] }));
    expect(pools).toHaveLength(3_299);
    expect(asked).toHaveLength(4);
    expect(pools[0]).toMatchObject({ token: TOKEN, money: SOL, listedMoney: 40, priceUsd: 30, symbol: "TKN", createdAt: 1_700_000_000_000 });
    // Raydium pages on for ever: a page of pools under its floor ends it.
    const raydiumRow = (n: number, tvl: number) => ({ id: fake(n), mintA: { address: SOL }, mintB: { address: TOKEN, symbol: "TKN" }, price: 4, mintAmountA: 40, mintAmountB: 160, tvl });
    let page = 0;
    const found = await readList(raydium, USD, async () => ((page += 1), { data: { data: Array.from({ length: 1_000 }, (_, index) => raydiumRow(page * 1_000 + index, page < 3 ? 5_000 : 2_900)) } }));
    expect([found.length, page]).toEqual([2_000, 3]);
    expect(found[0]).toMatchObject({ token: TOKEN, money: SOL, listedMoney: 40, priceUsd: 15 });
  });

  it("leaves out pools without money or with money on both sides, and follows Orca's cursor to its end", async () => {
    const odd = [row(1, 9_000, { token_y: { address: fake(900) } }), row(2, 9_000, { token_x: { address: USDC } }), row(3, 9_000)];
    expect(await readList(meteora, USD, async () => ({ data: odd }))).toMatchObject([{ address: fake(3) }]);
    const asked: string[] = [];
    const orcaRow = (n: number) => ({ address: fake(n), tokenMintA: TOKEN, tokenMintB: SOL, tokenA: { symbol: "TKN", decimals: 6 }, tokenB: { decimals: 9 }, tokenBalanceA: "1", tokenBalanceB: "2000000000", price: "0.1", tvlUsdc: "9000" });
    const pools = await readList(orca, USD, async (url) => (asked.push(url), { data: Array.from({ length: 1_000 }, (_, index) => orcaRow(asked.length * 1_000 + index)), meta: { cursor: { next: asked.length < 3 ? `c&${asked.length}` : null } } }));
    expect(pools).toHaveLength(3_000);
    expect(asked[1]).toContain("next=c%261");
    expect(pools[0]).toMatchObject({ listedMoney: 2, priceUsd: 6 });
  });

  it("throws on an answer that is not a list, and on a list without an end, instead of leaving pools out", async () => {
    await expect(readList(meteora, USD, async () => ({ error: "busy" }))).rejects.toThrow("meteora gave no list on page 1");
    await expect(readList(meteora, USD, async () => ({ data: Array.from({ length: 1_000 }, (_, index) => row(index, 9_000)) }), 5)).rejects.toThrow("did not end after 5 pages");
  });
});

describe("the Solana Index", () => {
  const at = NOW / 1000;
  /** More money in a pool means fewer tokens, unless told otherwise. */
  const balance = (n: number, moneyRaw: number, tokenRaw = 1e12 - moneyRaw) => ({ ...pool(n), tokenRaw, moneyRaw });
  /** Money in pools that are all old enough and in use. */
  const allCounted = (all: ReadonlyMap<string, number>): TokenMoney => ({ all, counted: all, idle: new Map() });

  it("remembers when each pool was first seen and when it was last used", () => {
    const first = rememberPools(null, [balance(10, 5e9), balance(20, 6e9)], at, new Map([[fake(20), at - 900_000]]));
    expect(first.map(({ since, movedSince }) => [since, movedSince])).toEqual([[at, 0], [at - 900_000, 0]]);
    const later = rememberPools({ at, pools: first }, [balance(10, 5e9), balance(20, 7e9), balance(30, 1e9)], at + 21_600, new Map([[fake(30), at + 9e9]]));
    // A start date in the future is not believed.
    expect(later.map(({ since, movedSince }) => [since, movedSince])).toEqual([[at, 0], [at - 900_000, at], [at + 21_600, 0]]);
    expect(rememberPools({ at: at + 21_600, pools: later }, [balance(20, 7e9)], at + 43_200)[0]).toMatchObject({ since: at - 900_000, movedSince: at });
  });

  it("counts a pool that is a day old and in use, and calls it idle once it held the same number of tokens in every build of a whole day", () => {
    // Each pool's token is its own, so what a token has says what its pool counts as.
    const own = (pools: ReturnType<typeof rememberPools>) => pools.map((pool) => ({ ...pool, token: pool.address }));
    const using = (hours: number) => {
      const { counted, idle } = moneyByUse(own(pools), PRICES, at + hours * 3_600);
      return [[...counted.keys()], [...idle.keys()]];
    };
    let pools = rememberPools(null, [balance(10, 5e9), balance(20, 5e9)], at, new Map([[fake(10), at - 900_000]]));
    const seen: string[][][] = [using(0)];
    for (const hours of [12, 23, 24, 30, 36]) {
      // The second is traded in before the build at 23 hours. A third is found at 24. Each build finds that the first one's fees were
      // collected again: some of its money is gone, and none of its tokens.
      const now = [balance(10, 5e9 - hours, 1e12 - 5e9), balance(20, hours < 23 ? 5e9 : 4e9), ...(hours < 24 ? [] : [balance(30, 1e9)])];
      pools = rememberPools({ at: at + (hours - 6) * 3_600, pools }, now, at + hours * 3_600, new Map([[fake(30), at - 900_000]]));
      seen.push(using(hours));
    }
    // The first and third are old by their exchange's word, the second only once it has been seen for a day.
    expect(seen).toEqual([[[fake(10)], []], [[fake(10)], []], [[fake(10)], []], [[fake(20), fake(30)], [fake(10)]], [[fake(20), fake(30)], [fake(10)]], [[fake(20), fake(30)], [fake(10)]]]);
    pools = rememberPools({ at: at + 36 * 3_600, pools }, [balance(10, 5e9 - 48, 1e12 - 5e9), balance(20, 4e9), balance(30, 1e9)], at + 48 * 3_600);
    expect(using(48)).toEqual([[], [fake(10), fake(20), fake(30)]]);
  });

  it("grades no money nobody used for a day, and says how much there is when it would lift the grade", () => {
    const all = new Map([["dead", 500_000], ["half", 150_000], ["busy", 500_000], ["new", 500_000], ["moved", 40_000], ["grown", 900_000]]);
    const idle = new Map([["dead", 500_000], ["half", 60_000], ["busy", 60_000], ["grown", 500_000]]);
    // "moved" has had its money all along, but put it in another pool this morning. "grown" got $395,000 today.
    const counted = new Map([["half", 90_000], ["busy", 440_000], ["new", 500_000], ["moved", 500], ["grown", 5_000]]);
    const history: BackingHistory = Object.fromEntries([...all].map(([mint, usd]) => [mint, { since: mint === "new" ? NOW : 0, points: [[NOW, mint === "grown" ? 505_000 : usd]] }]));
    const { rows, notes } = rateSolanaTokens({ all, counted, idle }, history, new Map(), PRICES, new Date(NOW));
    expect(Object.fromEntries(rows.map((row) => [row[0], row.slice(3)]))).toEqual({ dead: [0, "F"], half: [90_000, "C"], busy: [440_000, "B"], new: [0, "F"], moved: [500, "F"], grown: [5_000, "D"] });
    expect(notes).toEqual({ dead: { idleUsd: 500_000 }, half: { idleUsd: 60_000 }, new: { notYetHeldUsd: 500_000 }, moved: { notYetHeldUsd: 40_000 }, grown: { notYetHeldUsd: 400_000, idleUsd: 500_000 } });
  });

  it("adds up real money by token, and keeps a token near the line from going in and out", () => {
    const pools = [{ token: "a", money: SOL, moneyRaw: 10e9 }, { token: "a", money: USDC, moneyRaw: 1_500e6 }, { token: "b", money: fake(900), moneyRaw: 9e15 }];
    expect([...backingOf(pools, PRICES)]).toEqual([["a", 2_100], ["b", 0]]);
    expect(moneyUsd(SOL, 1, PRICES)).toBeCloseTo(6e-8, 12);
    const backing = new Map([["new", 1_999], ["joins", 2_000], ["known", 1_000], ["gone", 999]]);
    expect([...tokensToKeep(backing, new Set(["known", "gone"]))]).toEqual(["joins", "known"]);
  });

  it("grades only money that has been there for 24 hours, the least of it, and says what is still waiting", () => {
    const facts = new Map([["old", { symbol: "OLD", priceUsd: 1.23456789 }], [FAKE_USDT, { symbol: "USDT", priceUsd: 1 }]]);
    let history: BackingHistory = {};
    const steps: [hours: number, money: Record<string, number>][] = [[0, { old: 150_000 }], [6, { old: 25_000 }], [12, { old: 150_000 }], [18, { old: 2_000_000, [FAKE_USDT]: 40_000 }], [25, { old: 2_000_000, [FAKE_USDT]: 40_000, dust: 2_500 }]];
    const grades = steps.map(([hours, money]) => {
      const now = NOW + hours * HOUR;
      history = recordBacking(history, new Map(Object.entries(money)), now, true);
      return rateSolanaTokens(allCounted(new Map(Object.entries(money))), history, facts, PRICES, new Date(now));
    });
    // The very first build has seen nothing for a day, so it grades nothing.
    expect(grades[0]!.rows).toEqual([["old", "OLD", 1.23457, 0, "F"]]);
    expect(grades[0]!.notes).toEqual({ old: { notYetHeldUsd: 150_000 } });
    const last = grades.at(-1)!;
    // $2,000,000 since yesterday evening, $25,000 at its lowest in the last day.
    expect(last.rows).toEqual([["old", "OLD", 1.23457, 25_000, "C"], [FAKE_USDT, "USDT", 1, 0, "F"]]);
    expect(last.notes).toEqual({ old: { notYetHeldUsd: 2_000_000 }, [FAKE_USDT]: { imitates: "USDT", notYetHeldUsd: 40_000 } });
    expect(last.counts).toEqual({ A: 0, B: 0, C: 1, D: 0, F: 1 });
  });

  it("does not take money that came between two builds a day apart for money that was there all along", () => {
    const build = (history: BackingHistory, usd: number, hours: number) => recordBacking(history, new Map([["t", usd]]), NOW + hours * HOUR, true);
    const graded = (history: BackingHistory, usd: number, hours: number) => rateSolanaTokens(allCounted(new Map([["t", usd]])), history, new Map(), PRICES, new Date(NOW + hours * HOUR)).rows[0]!.slice(3);
    let history = build(build({}, 5_000, 0), 5_000, 6);
    // The robot was down for 30 hours, and somebody put $3,000,000 in just before it came back.
    history = build(history, 3_000_000, 36);
    expect(graded(history, 3_000_000, 36)).toEqual([5_000, "D"]);
    // It counts once it has been seen there for a day.
    history = build(history, 3_000_000, 48);
    expect(graded(history, 3_000_000, 48)).toEqual([5_000, "D"]);
    history = build(history, 3_000_000, 60);
    history = build(history, 3_000_000, 61);
    expect(graded(history, 3_000_000, 61)).toEqual([3_000_000, "A"]);
  });

  it("is refused by the same guard as NEAR's when money or tokens vanish all at once", () => {
    const rows = (count: number, usd: number) => ({ rows: Array.from({ length: count }, (_, index) => [`t${index}`, "T", 1, usd, usd >= 20_000 ? "C" : "F"] as const) });
    const never = () => false;
    expect(editionAnomaly(rows(100, 50_000), rows(100, 45_000), never)).toBeNull();
    expect(editionAnomaly(rows(100, 50_000), rows(60, 50_000), never)).toContain("tokens priced fell");
    expect(editionAnomaly(rows(100, 50_000), rows(100, 2_000), never)).toContain("graded above F fell");
    expect(editionAnomaly(rows(100, 50_000), rows(100, 200_000), never)).toContain("rose");
  });

  it("names a token from its mint, its Metaplex record or the list, and prices it in its deepest pool", async () => {
    const mint = (decimals: number, symbol?: string) => ({ data: { program: "spl-token", parsed: { type: "mint", info: { decimals, ...(symbol ? { extensions: [{ extension: "tokenMetadata", state: { symbol } }] } : {}) } } } });
    const [listed, inMint, nameless, broken, renamed] = [fake(1), fake(2), fake(3), fake(4), fake(5)];
    const answers: Record<string, unknown> = { [listed]: mint(6), [inMint]: mint(9, "INM"), [nameless]: mint(0), [broken]: { data: ["AAAA", "base64"] }, [renamed]: mint(6) };
    const text = (value: string) => [...new Uint8Array(new Uint32Array([value.length]).buffer), ...new TextEncoder().encode(value)];
    const record = programAddress(METAPLEX, ["metadata", addressBytes(METAPLEX), addressBytes(renamed)]);
    const { reader, asked } = solana({ [record]: account(METAPLEX, bytesOf([[65, Uint8Array.from([...text("Tether"), ...text("USDT")])]], 200)) }, (method, [addresses, options]) => ("dataSlice" in options ? undefined : { value: (addresses as string[]).map((address) => answers[address] ?? null) }));
    const tokens = await readTokenFacts(reader, [listed, inMint, nameless, broken, renamed], new Map([[listed, "LST"], [renamed, "FOO"]]));
    // Its own record says it is called USDT by now, whatever the list still says.
    expect(tokens).toEqual({ [listed]: ["LST", 6], [inMint]: ["INM", 9], [nameless]: [null, 0], [renamed]: ["USDT", 6] });
    expect(asked).toHaveLength(2);
    // 10 SOL against 1,000 tokens: $0.60. The smaller pool's listed price is not used.
    const balances = [{ ...pool(10, { token: listed }), tokenRaw: 1_000e6, moneyRaw: 10e9 }, { ...pool(20, { token: listed }), tokenRaw: 1, moneyRaw: 1e9 }, { ...pool(30, { token: inMint, program: PROGRAM.orca }), tokenRaw: 5, moneyRaw: 9e9 }];
    const priced = tokenPrices([listed, inMint], balances, tokens, new Map([[fake(20), 99]]), USD);
    expect([...priced]).toEqual([[listed, { symbol: "LST", priceUsd: 0.6 }], [inMint, { symbol: "INM", priceUsd: null }]]);
  });
});
