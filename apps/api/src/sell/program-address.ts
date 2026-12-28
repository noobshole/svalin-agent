/**
 * The address a Solana program gives an account it keeps, worked out from what it is for. The same answer as
 * @solana/kit's getProgramDerivedAddress for a small part of the computing: a sell check needs five, and
 * Cloudflare's free plan counts milliseconds.
 */
import { createHash } from "node:crypto";

import { address, getAddressEncoder } from "@solana/kit";

import { addressAt } from "./vaults.js";

/** Ed25519's prime and its curve constant d. */
const P = 2n ** 255n - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;

export const addressBytes = (value: string): Uint8Array => Uint8Array.from(getAddressEncoder().encode(address(value)));

export function programAddress(program: string, seeds: (string | Uint8Array)[]): string {
  const owner = addressBytes(program);
  for (let bump = 255; bump >= 0; bump -= 1) {
    const hash = createHash("sha256");
    for (const seed of seeds) hash.update(seed);
    const found = hash.update(Uint8Array.of(bump)).update(owner).update("ProgramDerivedAddress").digest();
    if (!couldHaveKey(found)) return addressAt(found, 0);
  }
  throw new Error("No address for these seeds.");
}

/** Whether the bytes are a point on the curve, which a program's address must not be: somebody could hold its key. */
function couldHaveKey(bytes: Buffer): boolean {
  const y = BigInt(`0x${Buffer.from(bytes).reverse().toString("hex")}`) & (2n ** 255n - 1n);
  const y2 = (y * y) % P;
  // On the curve, x² = (y² - 1) / (d·y² + 1). That has a root exactly when the product of the two does, which
  // the Jacobi symbol tells without looking for the root.
  let a = ((y2 + P - 1n) * ((D * y2 + 1n) % P)) % P;
  let n = P;
  let root = true;
  while (a !== 0n) {
    for (; (a & 1n) === 0n; a >>= 1n) if ((n & 7n) === 3n || (n & 7n) === 5n) root = !root;
    if ((a & 3n) === 3n && (n & 3n) === 3n) root = !root;
    [a, n] = [n % a, a];
  }
  return root || n !== 1n;
}
