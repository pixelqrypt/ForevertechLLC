#!/usr/bin/env node
/**
 * `output: "standalone"` produces .next/standalone/server.js without the public
 * folder or the static chunks, which Next documents as something you copy in
 * yourself. This runs after `next build` so both Render (node server.js) and the
 * Dockerfile get a complete, self-contained server.
 */
import { cp, access, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

const root = process.cwd();
const standalone = path.join(root, ".next", "standalone");

async function exists(target) {
  try {
    await access(target, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!(await exists(path.join(standalone, "server.js")))) {
    console.error("[standalone] .next/standalone/server.js is missing — is output: 'standalone' set?");
    process.exit(1);
  }

  const publicDir = path.join(root, "public");
  if (await exists(publicDir)) {
    await cp(publicDir, path.join(standalone, "public"), { recursive: true });
    console.log("[standalone] copied public/");
  }

  const staticDir = path.join(root, ".next", "static");
  if (await exists(staticDir)) {
    await mkdir(path.join(standalone, ".next"), { recursive: true });
    await cp(staticDir, path.join(standalone, ".next", "static"), { recursive: true });
    console.log("[standalone] copied .next/static");
  }
}

await main();
