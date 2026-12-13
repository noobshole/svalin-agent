import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/env.js";

const example = parseEnv(readFileSync(new URL("../../../.env.example", import.meta.url), "utf8")) as Record<string, string>;

describe(".env.example", () => {
  it("starts the API as it is, as the README says", () => {
    expect(loadConfig(example).portfolio.source).toBe("live");
  });

  it("shows the prices and limits the API uses by default", () => {
    const fromExample = loadConfig(example);
    const byDefault = loadConfig({ NODE_ENV: "development" });
    expect(fromExample.payments.prices).toEqual(byDefault.payments.prices);
    expect(fromExample.payments.keyPrices).toEqual(byDefault.payments.keyPrices);
    expect(fromExample.pro).toEqual(byDefault.pro);
    expect(fromExample.demo).toEqual(byDefault.demo);
    expect(fromExample.sell).toEqual(byDefault.sell);
  });
});
