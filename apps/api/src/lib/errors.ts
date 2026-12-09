import type { ApiError as ApiErrorBody, TokenNotice } from "@svalin-agent/shared";

export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 405 | 409 | 422 | 429 | 501 | 502 | 503,
    readonly code: string,
    message: string,
    readonly hint?: string,
    readonly token?: TokenNotice,
  ) {
    super(message);
  }

  toBody(): ApiErrorBody {
    return {
      error: this.message,
      code: this.code,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.token ? { token: this.token } : {}),
    };
  }
}

/**
 * The address is a token, not a wallet. A 4xx, so a paid call is not charged, and it carries the
 * token's Svalin Index grade where there is one.
 */
export function tokenAddressError(token: TokenNotice, explanation?: string): ApiError {
  const what = token.symbol ? `the ${token.symbol} token` : "a token";
  let hint: string;
  if (explanation) {
    hint = explanation;
  } else if (token.grade !== null && token.backingUsd !== null) {
    const edition = token.edition ? ` (edition of ${token.edition.generatedAt.slice(0, 10)}, ${token.edition.methodology})` : "";
    const test = token.selfDeclaredTest ? " Its own on-chain name says it is a test or not to be bought." : "";
    hint = `Liquidity grade ${token.grade} in the Svalin Index${edition}: $${token.backingUsd.toLocaleString("en-US")} of real backing in its pools.${test} What selling it would fetch: GET /v1/exit/${token.address} (free trial: /v1/demo/exit/${token.address}).`;
  } else if (token.chain === "near") {
    hint = "It is one of the trusted tokens Svalin values others against, counted at full value in reports.";
  } else {
    hint = `What selling it would really fetch, and whether its issuer can stop the sale: GET /v1/demo/sell/${token.address} (free).`;
  }
  return new ApiError(422, "token_address", `This is ${what}, not a wallet. Send the address of a wallet that holds it.`, hint, token);
}
