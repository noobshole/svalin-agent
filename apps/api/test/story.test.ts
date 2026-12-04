import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { ONE_LINE, SHORT_DESCRIPTION, TAGLINE } from "../src/catalog.js";
import { testConfig } from "./helpers.js";

/** A file from the repository root, so the copies that cannot import catalog.ts are checked too. */
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

describe("one story from catalog.ts", () => {
  it("keeps the short description inside the MCP Registry's 100 characters", () => {
    expect(SHORT_DESCRIPTION.length).toBeLessThanOrEqual(100);
    expect(TAGLINE.startsWith(`${ONE_LINE} ${SHORT_DESCRIPTION}`)).toBe(true);
  });

  it("says the same line in GET /, llms.txt and the OpenAPI document, payee check first", async () => {
    const app = createApp(testConfig());
    expect((await (await app.request("/")).json()).tagline).toBe(TAGLINE);
    expect((await (await app.request("/openapi.json")).json()).info.description).toBe(TAGLINE);
    const llms = await (await app.request("/llms.txt")).text();
    expect(llms).toContain(`> ${TAGLINE}`);
    const endpoints = llms.split("## Endpoints")[1] ?? "";
    expect(endpoints.indexOf("/v1/check/")).toBeGreaterThan(-1);
    expect(endpoints.indexOf("/v1/check/")).toBeLessThan(endpoints.indexOf("/v1/risk/"));
    expect(endpoints.indexOf("/v1/check/")).toBeLessThan(endpoints.indexOf("/v1/index/"));
  });

  it("matches svalin-mcp's package.json and server.json", () => {
    const pkg = JSON.parse(read("packages/mcp/package.json"));
    const server = JSON.parse(read("packages/mcp/server.json"));
    expect(server.description).toBe(SHORT_DESCRIPTION);
    expect(pkg.description).toContain(`${ONE_LINE} ${SHORT_DESCRIPTION}`);
  });

  it("matches the README's first lines and the website's meta description", () => {
    const readme = read("README.md");
    const intro = readme.slice(0, readme.indexOf("\n## "));
    expect(intro.replace(/\s+/g, " ")).toContain(`${ONE_LINE} ${SHORT_DESCRIPTION}`);
    const layout = read("apps/web/app/layout.tsx");
    const description = /\n {2}description: "([^"]*)"/.exec(layout)?.[1];
    expect(description).toContain(`${ONE_LINE} ${SHORT_DESCRIPTION}`);
    const title = /\n {2}title: "([^"]*)"/.exec(layout)?.[1] ?? "";
    expect(title.toLowerCase()).toContain(ONE_LINE.toLowerCase().replace(/\.$/, ""));
    const preview = /openGraph: \{[^}]*description: "([^"]*)"/.exec(read("apps/web/app/page.tsx"))?.[1];
    expect(preview).toContain(SHORT_DESCRIPTION);
  });

  it("matches svalin-mcp's README first lines", () => {
    const readme = read("packages/mcp/README.md");
    const intro = readme.slice(0, readme.indexOf("\n## ")).replace(/\s+/g, " ");
    expect(intro).toContain(`${ONE_LINE} ${SHORT_DESCRIPTION}`);
  });
});
