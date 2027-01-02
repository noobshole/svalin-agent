/**
 * The newest Solana transaction version Svalin parses. Asked for less, Solana answers a newer
 * transaction with an error, so every read of a transaction or a block must say it.
 */
export const MAX_TRANSACTION_VERSION = 1;
