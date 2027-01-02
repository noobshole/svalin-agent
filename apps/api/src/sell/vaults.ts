/**
 * What a Solana pool really holds, read from the pool's own token accounts. A listing can go on showing
 * money after it has left: on 13 December 2026 CoinGecko showed 319 SOL in the CHONKS pool, and Solana
 * showed 0.000001. Pure parsing only; the reads are in sources/helius-source.ts.
 */
import { SOLANA_POOL_PROGRAMS, WSOL_MINT } from "@svalin-agent/chain-config";

/** Whole tokens of each mint a pool holds on Solana. */
export type PoolHoldings = Record<string, number>;
/** What one token account holds, in whole tokens and in raw units. */
export type TokenAmount = { mint: string; amount: number; raw: number };

export interface VaultReader {
  /** By pool address: null when the pool no longer exists. A pool whose program Svalin cannot read is missing. */
  readVaults(pools: string[]): Promise<Map<string, PoolHoldings | null>>;
}

/** The start of a pool account, in base64: enough for every vault address in SOLANA_POOL_PROGRAMS. */
export type PoolAccount = { owner: string; lamports: number; data: [string, string] };
/** A token account as the RPC parses it. */
export type VaultAccount = { data?: { parsed?: { type?: string; info?: { owner?: string; mint?: string; tokenAmount?: { amount?: string; uiAmountString?: string } } } } };

/** Bytes to read of each pool account. */
export const POOL_HEAD_BYTES = 400;
export const ADDRESS_BYTES = 32;

/** Bytes that hold every place this program's pools are read at, so a search returns no more than it needs. */
export function headBytes(program: string): number {
  const { vaults, mints = [], size } = SOLANA_POOL_PROGRAMS[program]!;
  return Math.max(...[...(vaults ?? []), ...mints].map((offset) => offset + ADDRESS_BYTES), size === undefined ? 0 : size + 8);
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Five base58 digits, the most that keeps every step below inside a safe integer. */
const GROUP = 58 ** 5;

/**
 * The address at `offset`, in base58. @solana/kit does the same through BigInt, about ten times slower,
 * and a sell check reads hundreds of addresses within a free Cloudflare Worker's 10 ms (tested against it).
 */
export function addressAt(bytes: Uint8Array, offset: number): string {
  const groups: number[] = [];
  for (let index = offset; index < offset + ADDRESS_BYTES; index += 2) {
    let carry = bytes[index]! * 256 + bytes[index + 1]!;
    for (let place = 0; place < groups.length; place += 1) {
      const value = groups[place]! * 65_536 + carry;
      groups[place] = value % GROUP;
      carry = Math.floor(value / GROUP);
    }
    for (; carry > 0; carry = Math.floor(carry / GROUP)) groups.push(carry % GROUP);
  }
  let digits = "";
  for (const group of groups) for (let left = group, place = 0; place < 5; place += 1, left = Math.floor(left / 58)) digits = BASE58[left % 58] + digits;
  let zeros = 0;
  while (zeros < ADDRESS_BYTES && bytes[offset + zeros] === 0) zeros += 1;
  return "1".repeat(zeros) + digits.replace(/^1+/, "");
}

/** The pool's two vaults, or null when its program is unknown or keeps them out of sight. */
export function vaultAddresses(pool: PoolAccount): [string, string] | null {
  const offsets = Object.hasOwn(SOLANA_POOL_PROGRAMS, pool.owner) ? SOLANA_POOL_PROGRAMS[pool.owner]!.vaults : null;
  if (!offsets) return null;
  const bytes = Buffer.from(pool.data[0], "base64");
  if (bytes.length < Math.max(...offsets) + ADDRESS_BYTES) return null;
  return [addressAt(bytes, offsets[0]), addressAt(bytes, offsets[1])];
}

/** A pool that keeps its SOL (listed by its wrapped mint) in its own account rather than in a vault (a pump.fun curve). */
export function nativeHoldings(pool: PoolAccount): PoolHoldings | null {
  const native = Object.hasOwn(SOLANA_POOL_PROGRAMS, pool.owner) && SOLANA_POOL_PROGRAMS[pool.owner]!.holdsNativeSol;
  return native ? { [WSOL_MINT]: pool.lamports / 1e9 } : null;
}

/** What the two vaults hold. A vault that is gone or is not a token account is left out, so it changes nothing. */
export function vaultHoldings(vaults: (VaultAccount | null)[]): PoolHoldings {
  const held: PoolHoldings = {};
  for (const vault of vaults) {
    const parsed = vault?.data?.parsed;
    const amount = Number(parsed?.info?.tokenAmount?.uiAmountString ?? Number.NaN);
    if (parsed?.type !== "account" || !parsed.info?.mint || !Number.isFinite(amount)) continue;
    held[parsed.info.mint] = amount;
  }
  return held;
}
