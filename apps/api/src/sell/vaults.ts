/**
 * What a Solana pool really holds, read from the pool's own token accounts. A listing can go on showing
 * money after it has left: on 13 December 2026 CoinGecko showed 319 SOL in the CHONKS pool, and Solana
 * showed 0.000001. Pure parsing only; the reads are in sources/helius-source.ts.
 */
import { SOLANA_POOL_PROGRAMS } from "@svalin-agent/chain-config";
import { getAddressDecoder } from "@solana/kit";

/** Whole tokens of each mint a pool holds on Solana. */
export type PoolHoldings = Record<string, number>;

export interface VaultReader {
  /** By pool address: null when the pool no longer exists. A pool whose program Svalin cannot read is missing. */
  readVaults(pools: string[]): Promise<Map<string, PoolHoldings | null>>;
}

/** The start of a pool account, in base64: enough for every vault address in SOLANA_POOL_PROGRAMS. */
export type PoolAccount = { owner: string; lamports: number; data: [string, string] };
/** A token account as the RPC parses it. */
export type VaultAccount = { data?: { parsed?: { type?: string; info?: { mint?: string; tokenAmount?: { uiAmountString?: string } } } } };

/** Bytes to read of each pool account. */
export const POOL_HEAD_BYTES = 400;
const ADDRESS_BYTES = 32;
/** Listings name SOL by its wrapped mint, also in a pool that keeps plain SOL. */
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/** The pool's two vaults, or null when its program is unknown or keeps them out of sight. */
export function vaultAddresses(pool: PoolAccount): [string, string] | null {
  const offsets = Object.hasOwn(SOLANA_POOL_PROGRAMS, pool.owner) ? SOLANA_POOL_PROGRAMS[pool.owner]!.vaults : null;
  if (!offsets) return null;
  const bytes = Uint8Array.from(atob(pool.data[0]), (char) => char.charCodeAt(0));
  if (bytes.length < Math.max(...offsets) + ADDRESS_BYTES) return null;
  const at = (offset: number): string => getAddressDecoder().decode(bytes.subarray(offset, offset + ADDRESS_BYTES));
  return [at(offsets[0]), at(offsets[1])];
}

/** A pool that keeps its SOL in its own account rather than in a vault (a pump.fun curve). */
export function nativeHoldings(pool: PoolAccount): PoolHoldings | null {
  const native = Object.hasOwn(SOLANA_POOL_PROGRAMS, pool.owner) && SOLANA_POOL_PROGRAMS[pool.owner]!.holdsNativeSol;
  return native ? { [WRAPPED_SOL]: pool.lamports / 1e9 } : null;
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
