#!/usr/bin/env node
/**
 * Build production multi-origin static deployment folders for VeriMesh.
 * Rewrites local loopback origins to production HTTPS hosts, recompiles each
 * site's .network.json and discovery artifacts, strips .hocon sources, and
 * emits Cloudflare Pages / Netlify compatible _headers (CORS * + worker CSP).
 *
 * Usage:
 *   node scripts/build-deployment.mjs [--out <dir>] [--desk-host <host>]
 *        [--nordgrid-host <host>] [--helios-host <host>] [--check-only]
 *        [--runtime-src <dir>] [--builder <file>]
 */

import { execFileSync } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_UPSTREAM = process.env.OAW_UPSTREAM_DIR || "/tmp/oaw-upstream-ref";

const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
const TEXT_EXTENSIONS = new Set([".html", ".js", ".mjs", ".json", ".hocon", ".css", ".svg", ".md", ".txt"]);
const SKIP_NAMES = new Set([".DS_Store"]);

const USAGE = [
  "Usage: node scripts/build-deployment.mjs [options]",
  "  --out <dir>            Output directory for the 3 static site roots (default: ./dist)",
  "  --desk-host <host>     Production hostname for verimesh-desk (default: verimesh-desk.pages.dev)",
  "  --nordgrid-host <host> Production hostname for nordgrid-compute (default: nordgrid-compute.pages.dev)",
  "  --helios-host <host>   Production hostname for helios-ecoaudit (default: helios-ecoaudit.pages.dev)",
  "  --runtime-src <dir>    Fallback runtime directory if a site has no runtime/ copy yet",
  "  --builder <file>       Path to build_network.mjs",
  "  --check-only           Build into a temporary folder, validate outputs, and clean up",
  "  --help                 Show this help message",
].join("\n");

function normalizeHost(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

function parseArgs(argv) {
  const options = {
    out: path.join(REPO_ROOT, "dist"),
    outExplicit: false,
    deskHost: "verimesh-desk.pages.dev",
    nordgridHost: "nordgrid-compute.pages.dev",
    heliosHost: "helios-ecoaudit.pages.dev",
    runtimeSrc: path.join(DEFAULT_UPSTREAM, "skills", "agentify-website", "runtime"),
    builder: path.join(DEFAULT_UPSTREAM, "skills", "agentify-website", "scripts", "build_network.mjs"),
    checkOnly: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--check-only") {
      options.checkOnly = true;
    } else if (
      arg === "--out"
      || arg === "--desk-host"
      || arg === "--nordgrid-host"
      || arg === "--helios-host"
      || arg === "--runtime-src"
      || arg === "--builder"
    ) {
      const value = argv[i + 1];
      if (!value) throw new Error(`${arg} requires a value.`);
      if (arg === "--out") {
        options.out = path.resolve(value);
        options.outExplicit = true;
      } else if (arg === "--desk-host") {
        options.deskHost = normalizeHost(value);
      } else if (arg === "--nordgrid-host") {
        options.nordgridHost = normalizeHost(value);
      } else if (arg === "--helios-host") {
        options.heliosHost = normalizeHost(value);
      } else if (arg === "--runtime-src") {
        options.runtimeSrc = path.resolve(value);
      } else if (arg === "--builder") {
        options.builder = path.resolve(value);
      }
      i += 1;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  for (const [label, host] of [
    ["--desk-host", options.deskHost],
    ["--nordgrid-host", options.nordgridHost],
    ["--helios-host", options.heliosHost],
  ]) {
    if (!host || /\s/.test(host) || host.includes("/")) {
      throw new Error(`${label} must be a valid hostname (got "${host}").`);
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

export function deploymentHeaders(network) {
  const publicFiles = [
    "/agent-manifest.json",
    `/${network}.network.json`,
    "/links.json",
    "/agent-mcp.json",
    "/.well-known/nsdeploy.json",
    "/.well-known/nsdeploy-agent.json",
    "/.well-known/agent-card.json",
    "/.well-known/nanda-agent.json",
  ];
  return (
    publicFiles.map((file) => `${file}\n  Access-Control-Allow-Origin: *\n`).join("")
    + `/runtime/sandbox-worker.js\n  Content-Security-Policy: ${WORKER_CSP}\n`
  );
}

async function copyAndRewriteTree(srcDir, dstDir, replacements, relPrefix = "") {
  await mkdir(dstDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_NAMES.has(entry.name) || entry.name.endsWith(".log")) {
      continue;
    }
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);

    // Copy runtime/ and kit/ verbatim without rewriting loopback keywords inside library code.
    if (entry.isDirectory() && (relPath === "runtime" || relPath === "kit")) {
      await cp(srcPath, dstPath, { recursive: true });
      continue;
    }

    if (entry.isDirectory()) {
      await copyAndRewriteTree(srcPath, dstPath, replacements, relPath);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext)) {
        let content = await readFile(srcPath, "utf8");
        for (const [from, to] of replacements) {
          content = content.replaceAll(from, to);
        }
        await writeFile(dstPath, content, "utf8");
      } else {
        await cp(srcPath, dstPath);
      }
    }
  }
}

async function ensureRuntimeAndKit(targetDir, runtimeSrc) {
  const runtimeDst = path.join(targetDir, "runtime");
  if (!(await pathExists(runtimeDst))) {
    if (!(await pathExists(runtimeSrc))) {
      throw new Error(`Missing runtime/ in ${targetDir} and fallback ${runtimeSrc} does not exist.`);
    }
    await cp(runtimeSrc, runtimeDst, { recursive: true });
  }

  const kitSrc = path.join(REPO_ROOT, "packages", "oaw-trust-kit");
  const kitDst = path.join(targetDir, "kit");
  const entries = await readdir(kitSrc, { withFileTypes: true });
  await rm(kitDst, { recursive: true, force: true });
  await mkdir(kitDst, { recursive: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".js")) {
      await cp(path.join(kitSrc, entry.name), path.join(kitDst, entry.name));
    }
  }
}

async function collectFiles(dir, relPrefix = "", out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(fullPath, relPath, out);
    } else if (entry.isFile()) {
      out.push({ relPath, fullPath });
    }
  }
  return out;
}

async function verifySiteOutput(targetDir, site, loopbackOrigins) {
  const hoconPath = path.join(targetDir, `${site.network}.hocon`);
  if (await pathExists(hoconPath)) {
    throw new Error(`[${site.host}] Source .hocon file was not removed: ${hoconPath}`);
  }

  const requiredFiles = [
    "index.html",
    "_headers",
    "agent-manifest.json",
    `${site.network}.network.json`,
    "links.json",
    "agent-mcp.json",
    ".well-known/nsdeploy.json",
    ".well-known/nsdeploy-agent.json",
    ".well-known/agent-card.json",
    ".well-known/nanda-agent.json",
    "bridge/action-bridge.html",
    "bridge/agent-manifest.json",
    "runtime/sandbox-worker.js",
  ];

  for (const rel of requiredFiles) {
    const full = path.join(targetDir, rel);
    if (!(await pathExists(full))) {
      throw new Error(`[${site.host}] Missing required deployment artifact: ${rel}`);
    }
    if (rel.endsWith(".json")) {
      JSON.parse(await readFile(full, "utf8"));
    }
  }

  const headersText = await readFile(path.join(targetDir, "_headers"), "utf8");
  for (const expectedRoute of [
    "/agent-manifest.json",
    `/${site.network}.network.json`,
    "/links.json",
    "/agent-mcp.json",
    "/.well-known/nsdeploy.json",
    "/.well-known/nsdeploy-agent.json",
    "/.well-known/agent-card.json",
    "/.well-known/nanda-agent.json",
    "/runtime/sandbox-worker.js",
  ]) {
    if (!headersText.includes(expectedRoute)) {
      throw new Error(`[${site.host}] _headers is missing rule for ${expectedRoute}`);
    }
  }
  if (!headersText.includes(WORKER_CSP)) {
    throw new Error(`[${site.host}] _headers is missing sandbox-worker.js CSP`);
  }

  // Assert no residual local loopback URLs remain outside runtime/
  const files = await collectFiles(targetDir);
  for (const { relPath, fullPath } of files) {
    if (relPath.startsWith("runtime/") || relPath.startsWith("kit/")) continue;
    const ext = path.extname(relPath).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    const content = await readFile(fullPath, "utf8");
    for (const origin of loopbackOrigins) {
      if (content.includes(origin)) {
        throw new Error(`[${site.host}] Residual local origin "${origin}" found in ${relPath}`);
      }
    }
  }
}

export async function buildDeployment(options) {
  const sites = [
    {
      folder: "verimesh-desk",
      network: "verimesh_desk",
      local: "http://127.0.0.1:8080",
      placeholder: "https://verimesh-desk.example.com",
      host: options.deskHost,
    },
    {
      folder: "nordgrid-compute",
      network: "nordgrid_compute",
      local: "http://localhost:8081",
      placeholder: "https://nordgrid-compute.example.com",
      host: options.nordgridHost,
    },
    {
      folder: "helios-ecoaudit",
      network: "helios_ecoaudit",
      local: "http://[::1]:8083",
      placeholder: "https://helios-ecoaudit.example.com",
      host: options.heliosHost,
    },
  ];

  const replacements = [];
  const loopbackOrigins = [];
  for (const peer of sites) {
    const httpsOrigin = `https://${peer.host}`;
    replacements.push([peer.local, httpsOrigin]);
    replacements.push([peer.placeholder, httpsOrigin]);
    loopbackOrigins.push(peer.local);
  }

  let outputDir = options.out;
  let tempDir = null;
  if (options.checkOnly && !options.outExplicit) {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "verimesh-deploy-check-"));
    outputDir = tempDir;
  }

  try {
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });

    for (const site of sites) {
      const sourceDir = path.join(REPO_ROOT, "sites", site.folder);
      if (!(await pathExists(sourceDir))) {
        throw new Error(`Site source folder not found: ${sourceDir}`);
      }
      const targetDir = path.join(outputDir, site.host);
      await copyAndRewriteTree(sourceDir, targetDir, replacements);
      await ensureRuntimeAndKit(targetDir, options.runtimeSrc);

      const hoconPath = path.join(targetDir, `${site.network}.hocon`);
      const manifestPath = path.join(targetDir, "agent-manifest.json");
      const runtimePath = path.join(targetDir, "runtime");

      execFileSync(
        process.execPath,
        [options.builder, hoconPath, "--manifest", manifestPath, "--runtime", runtimePath],
        { stdio: "inherit" },
      );

      await rm(hoconPath, { force: true });
      await writeFile(path.join(targetDir, "_headers"), deploymentHeaders(site.network), "utf8");
      await verifySiteOutput(targetDir, site, loopbackOrigins);
      console.log(`[deploy] Verified ${site.host} (${site.network})`);
    }

    return { outputDir, hosts: sites.map((s) => s.host) };
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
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
    console.error(`Network builder script not found: ${options.builder}. Pass --builder or set OAW_UPSTREAM_DIR.`);
    return 2;
  }

  try {
    const result = await buildDeployment(options);
    if (options.checkOnly) {
      console.log(`Deployment check PASSED for hosts: ${result.hosts.join(", ")}`);
    } else {
      console.log(`VeriMesh production roots are ready in ${result.outputDir}`);
    }
    return 0;
  } catch (error) {
    console.error(`Deployment build failed: ${error.message}`);
    return 1;
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  process.exitCode = await main(process.argv.slice(2));
}
