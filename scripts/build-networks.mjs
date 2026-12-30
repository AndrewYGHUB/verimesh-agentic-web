#!/usr/bin/env node
/**
 * Sync the Open Agentic Web browser runtime and packages/oaw-trust-kit/*.js
 * into all three VeriMesh sites, then compile each site's .hocon into
 * .network.json, agent-mcp.json, .well-known/nsdeploy*.json, and bridge/action-bridge.html.
 *
 * Usage:
 *   node scripts/build-networks.mjs [--runtime-src <dir>] [--builder <file>] [--check] [--sites <csv>]
 */

import { execFileSync } from "node:child_process";
import { access, cp, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_UPSTREAM = process.env.OAW_UPSTREAM_DIR || "/tmp/oaw-upstream-ref";

export const VERIMESH_SITES = [
  { folder: "verimesh-desk", network: "verimesh_desk" },
  { folder: "nordgrid-compute", network: "nordgrid_compute" },
  { folder: "helios-ecoaudit", network: "helios_ecoaudit" },
];

const USAGE = [
  "Usage: node scripts/build-networks.mjs [options]",
  "  --runtime-src <dir>  Path to agentify-website/runtime (default: $OAW_UPSTREAM_DIR/skills/agentify-website/runtime)",
  "  --builder <file>     Path to build_network.mjs (default: $OAW_UPSTREAM_DIR/skills/agentify-website/scripts/build_network.mjs)",
  "  --sites <csv>        Comma-separated subset of site folders to build",
  "  --check              Verify generated outputs are up to date without overwriting files",
  "  --help               Show this help message",
].join("\n");

function parseArgs(argv) {
  const options = {
    runtimeSrc: path.join(DEFAULT_UPSTREAM, "skills", "agentify-website", "runtime"),
    builder: path.join(DEFAULT_UPSTREAM, "skills", "agentify-website", "scripts", "build_network.mjs"),
    check: false,
    sites: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--check") {
      options.check = true;
    } else if (arg === "--runtime-src" || arg === "--builder" || arg === "--sites") {
      const val = argv[i + 1];
      if (!val) throw new Error(`${arg} requires a value.`);
      if (arg === "--runtime-src") options.runtimeSrc = path.resolve(val);
      if (arg === "--builder") options.builder = path.resolve(val);
      if (arg === "--sites") options.sites = val.split(",").map((s) => s.trim()).filter(Boolean);
      i += 1;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return options;
}

async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function syncTrustKit(siteDir) {
  const kitSrc = path.join(REPO_ROOT, "packages", "oaw-trust-kit");
  const kitDst = path.join(siteDir, "kit");
  const entries = await readdir(kitSrc, { withFileTypes: true });
  const jsFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => entry.name)
    .sort();

  if (jsFiles.length === 0) {
    throw new Error(`No JavaScript modules found in ${kitSrc}`);
  }

  await rm(kitDst, { recursive: true, force: true });
  await mkdir(kitDst, { recursive: true });
  await Promise.all(
    jsFiles.map((file) => cp(path.join(kitSrc, file), path.join(kitDst, file))),
  );
  return jsFiles;
}

async function syncRuntime(runtimeSrc, siteDir) {
  const runtimeDst = path.join(siteDir, "runtime");
  if (!(await pathExists(runtimeSrc))) {
    if (await pathExists(runtimeDst)) {
      console.warn(`Note: runtime source ${runtimeSrc} not found; reusing existing ${runtimeDst}`);
      return;
    }
    throw new Error(
      `Runtime source directory not found: ${runtimeSrc}. Pass --runtime-src or set OAW_UPSTREAM_DIR.`,
    );
  }
  await rm(runtimeDst, { recursive: true, force: true });
  await cp(runtimeSrc, runtimeDst, { recursive: true });
}

async function buildSite(site, options) {
  const siteDir = path.join(REPO_ROOT, "sites", site.folder);
  const hoconPath = path.join(siteDir, `${site.network}.hocon`);
  const manifestPath = path.join(siteDir, "agent-manifest.json");
  const runtimeTarget = path.join(siteDir, "runtime");

  if (!(await pathExists(siteDir))) {
    throw new Error(`Site directory missing: ${siteDir}`);
  }
  if (!(await pathExists(hoconPath))) {
    throw new Error(`Network HOCON missing: ${hoconPath}`);
  }
  if (!(await pathExists(manifestPath))) {
    throw new Error(`Site manifest missing: ${manifestPath}`);
  }

  if (!options.check) {
    await syncRuntime(options.runtimeSrc, siteDir);
    const syncedKit = await syncTrustKit(siteDir);
    console.log(`[${site.folder}] Synced runtime/ and kit/ (${syncedKit.join(", ")})`);
  } else {
    if (!(await pathExists(runtimeTarget))) {
      throw new Error(`[${site.folder}] Missing runtime/ in check mode. Run npm run build first.`);
    }
    if (!(await pathExists(path.join(siteDir, "kit", "crypto-receipt.js")))) {
      throw new Error(`[${site.folder}] Missing kit/crypto-receipt.js in check mode. Run npm run build first.`);
    }
  }

  const args = [
    options.builder,
    hoconPath,
    "--manifest",
    manifestPath,
    "--runtime",
    runtimeTarget,
  ];
  if (options.check) {
    args.push("--check");
  }

  console.log(`[${site.folder}] Compiling ${site.network}.hocon...`);
  execFileSync(process.execPath, args, { stdio: "inherit" });
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  if (!(await pathExists(options.builder))) {
    console.error(
      `Network builder script not found: ${options.builder}. Pass --builder or set OAW_UPSTREAM_DIR.`,
    );
    return 2;
  }

  const selected = options.sites
    ? VERIMESH_SITES.filter((s) => options.sites.includes(s.folder))
    : VERIMESH_SITES;

  if (selected.length === 0) {
    console.error("No matching sites selected.");
    return 2;
  }

  try {
    for (const site of selected) {
      await buildSite(site, options);
    }
    console.log(`All ${selected.length} VeriMesh site network(s) ${options.check ? "verified" : "built"} successfully.`);
    return 0;
  } catch (error) {
    console.error(`Network build failed: ${error.message}`);
    return 1;
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  process.exitCode = await main(process.argv.slice(2));
}
