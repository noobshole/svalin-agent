// Writes packages/mcp/npm-shrinkwrap.json, so `npx svalin-mcp` installs exactly the dependency
// versions this repository's lockfile pins and its tests ran on, never a newer version published
// later. npm honours a published package's shrinkwrap; it never reads pnpm-lock.yaml.
// Run from anywhere after `pnpm install`: node packages/mcp/scripts/shrinkwrap.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mcp = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(mcp, "..", "..");
// pnpm lays out the production dependencies as npm would. The folder sits on the repository's own
// drive, because pnpm cannot deploy to another drive on Windows.
const tree = join(mcp, ".shrinkwrap-tree");

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });

rmSync(tree, { recursive: true, force: true });
// npm always packs a shrinkwrap, so the deploy would copy an old one into the tree.
rmSync(join(mcp, "npm-shrinkwrap.json"), { force: true });
try {
  // Not --legacy: that one resolves versions afresh instead of following the lockfile.
  run("pnpm", ["--filter", "svalin-mcp", "deploy", "--prod", "--config.inject-workspace-packages=true", "--config.node-linker=hoisted", tree], root);

  // Users never install the development tools, and npm cannot read pnpm's workspace: versions.
  const manifest = JSON.parse(readFileSync(join(tree, "package.json"), "utf8"));
  delete manifest.devDependencies;
  delete manifest.scripts;
  writeFileSync(join(tree, "package.json"), JSON.stringify(manifest, null, 2));
  run("npm", ["shrinkwrap", "--ignore-scripts", "--no-audit", "--no-fund"], tree);

  // npm records each package's version. The download address and checksum come from pnpm-lock.yaml.
  const lock = readFileSync(join(root, "pnpm-lock.yaml"), "utf8").replace(/\r\n/g, "\n");
  const integrity = new Map();
  for (const [, id, sha] of lock.matchAll(/^ {2}'?([^\s']+)'?:\n {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/=]+)/gm)) integrity.set(id, sha);

  const shrinkwrap = JSON.parse(readFileSync(join(tree, "npm-shrinkwrap.json"), "utf8"));
  // pnpm's deploy writes its own version notation into the top entry. Use the published package.json.
  const published = JSON.parse(readFileSync(join(mcp, "package.json"), "utf8"));
  const { name, version, license, bin, engines, dependencies } = published;
  shrinkwrap.name = name;
  shrinkwrap.version = version;
  shrinkwrap.packages[""] = { name, version, license, dependencies, bin, engines };
  for (const [dependency, range] of Object.entries(dependencies)) {
    if (!shrinkwrap.packages[`node_modules/${dependency}`]) throw new Error(`${dependency} (${range}) is missing from the tree`);
  }
  for (const [path, entry] of Object.entries(shrinkwrap.packages)) {
    if (path === "") continue;
    if (entry.link) throw new Error(`Unexpected link ${path} in the production tree`);
    // pnpm also installs optional peers that npm leaves out (ws's native speed-ups). Nothing needs them.
    if (entry.extraneous) {
      console.log(`left out ${path}, which nothing in the tree needs`);
      delete shrinkwrap.packages[path];
      continue;
    }
    const name = entry.name ?? path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    const sha = integrity.get(`${name}@${entry.version}`);
    if (!sha) throw new Error(`${name}@${entry.version} is not in pnpm-lock.yaml`);
    entry.resolved = `https://registry.npmjs.org/${name}/-/${name.split("/").pop()}-${entry.version}.tgz`;
    entry.integrity = sha;
  }
  writeFileSync(join(mcp, "npm-shrinkwrap.json"), `${JSON.stringify(shrinkwrap, null, 2)}\n`);
  console.log(`npm-shrinkwrap.json pins ${Object.keys(shrinkwrap.packages).length - 1} packages`);
} finally {
  rmSync(tree, { recursive: true, force: true });
}
