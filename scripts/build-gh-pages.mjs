#!/usr/bin/env node
/**
 * Build a unified GitHub Pages HTTPS static bundle for all three VeriMesh sites:
 *   /           -> verimesh-desk     (verimesh_desk)
 *   /nordgrid/  -> nordgrid-compute  (nordgrid_compute)
 *   /helios/    -> helios-ecoaudit   (helios_ecoaudit)
 *
 * Includes .nojekyll so .well-known/* discovery files are served cleanly by GitHub Pages.
 */

import { execFileSync } from "node:child_process";
import { access, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_UPSTREAM = process.env.OAW_UPSTREAM_DIR || "/tmp/oaw-upstream-ref";
const TEXT_EXTENSIONS = new Set([".html", ".js", ".mjs", ".json", ".hocon", ".css", ".svg", ".md", ".txt"]);
const SKIP_NAMES = new Set([".DS_Store"]);

function parseArgs(argv) {
  const opts = {
    out: path.join(REPO_ROOT, "dist-gh-pages"),
    origin: "https://andrewyghub.github.io",
    basePath: "/verimesh-agentic-web",
    builder: path.join(DEFAULT_UPSTREAM, "skills", "agentify-website", "scripts", "build_network.mjs"),
    runtimeSrc: path.join(DEFAULT_UPSTREAM, "skills", "agentify-website", "runtime"),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--out") opts.out = path.resolve(argv[++i]);
    else if (a === "--origin") opts.origin = String(argv[++i]).replace(/\/+$/, "");
    else if (a === "--base-path") opts.basePath = "/" + String(argv[++i]).replace(/^\/+|\/+$/g, "");
    else if (a === "--builder") opts.builder = path.resolve(argv[++i]);
    else if (a === "--runtime-src") opts.runtimeSrc = path.resolve(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

async function copyRewrite(srcDir, dstDir, replacements, relPrefix = "") {
  await mkdir(dstDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_NAMES.has(entry.name) || entry.name.endsWith(".log")) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory() && (rel === "runtime" || rel === "kit")) {
      await cp(srcPath, dstPath, { recursive: true });
      continue;
    }
    if (entry.isDirectory()) {
      await copyRewrite(srcPath, dstPath, replacements, rel);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext)) {
        let text = await readFile(srcPath, "utf8");
        for (const [from, to] of replacements) {
          text = text.replaceAll(from, to);
        }
        await writeFile(dstPath, text, "utf8");
      } else {
        await cp(srcPath, dstPath);
      }
    }
  }
}

async function patchJsonFile(filePath, mutator) {
  const obj = JSON.parse(await readFile(filePath, "utf8"));
  mutator(obj);
  await writeFile(filePath, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rootUrl = `${opts.origin}${opts.basePath}`;
  const sites = [
    {
      folder: "verimesh-desk",
      network: "verimesh_desk",
      subpath: "",
      pageUrl: `${rootUrl}/`,
      networkUrl: `${rootUrl}/verimesh_desk`,
    },
    {
      folder: "nordgrid-compute",
      network: "nordgrid_compute",
      subpath: "nordgrid",
      pageUrl: `${rootUrl}/nordgrid/`,
      networkUrl: `${rootUrl}/nordgrid/nordgrid_compute`,
    },
    {
      folder: "helios-ecoaudit",
      network: "helios_ecoaudit",
      subpath: "helios",
      pageUrl: `${rootUrl}/helios/`,
      networkUrl: `${rootUrl}/helios/helios_ecoaudit`,
    },
  ];

  // Order matters: longest exact URLs first, then trailing-slash page URLs, then bare origins.
  const replacements = [
    ["http://127.0.0.1:8080/verimesh_desk", `${rootUrl}/verimesh_desk`],
    ["http://localhost:8081/nordgrid_compute", `${rootUrl}/nordgrid/nordgrid_compute`],
    ["http://[::1]:8083/helios_ecoaudit", `${rootUrl}/helios/helios_ecoaudit`],
    ["http://127.0.0.1:8080/", `${rootUrl}/`],
    ["http://localhost:8081/", `${rootUrl}/nordgrid/`],
    ["http://[::1]:8083/", `${rootUrl}/helios/`],
    ["http://127.0.0.1:8080", opts.origin],
    ["http://localhost:8081", opts.origin],
    ["http://[::1]:8083", opts.origin],
  ];

  await rm(opts.out, { recursive: true, force: true });
  await mkdir(opts.out, { recursive: true });
  await writeFile(path.join(opts.out, ".nojekyll"), "", "utf8");

  for (const site of sites) {
    const src = path.join(REPO_ROOT, "sites", site.folder);
    const dst = site.subpath ? path.join(opts.out, site.subpath) : opts.out;
    await copyRewrite(src, dst, replacements);

    // Ensure kit/ is fresh from packages/oaw-trust-kit
    const kitDst = path.join(dst, "kit");
    await rm(kitDst, { recursive: true, force: true });
    await mkdir(kitDst, { recursive: true });
    for (const f of await readdir(path.join(REPO_ROOT, "packages", "oaw-trust-kit"))) {
      if (f.endsWith(".js")) {
        await cp(path.join(REPO_ROOT, "packages", "oaw-trust-kit", f), path.join(kitDst, f));
      }
    }
    if (!(await exists(path.join(dst, "runtime")))) {
      await cp(opts.runtimeSrc, path.join(dst, "runtime"), { recursive: true });
    }

    // Deduplicate allowed_peers / callerOrigins to clean bare HTTPS origin
    await patchJsonFile(path.join(dst, "agent-manifest.json"), (m) => {
      if (Array.isArray(m.allowed_peers)) {
        m.allowed_peers = [...new Set(m.allowed_peers.map((u) => new URL(u).origin))];
      }
    });
    await patchJsonFile(path.join(dst, ".well-known", "agent-card.json"), (c) => {
      c.url = site.pageUrl;
      if (c.provider?.url) c.provider.url = site.pageUrl;
      if (c.documentationUrl) c.documentationUrl = `${site.pageUrl}policies.html`;
      if (Array.isArray(c.extensions?.openAgenticWeb?.allowedPeers)) {
        c.extensions.openAgenticWeb.allowedPeers = [...new Set(c.extensions.openAgenticWeb.allowedPeers.map((u) => new URL(u).origin))];
      }
    });
    await patchJsonFile(path.join(dst, ".well-known", "nanda-agent.json"), (n) => {
      n.origin = opts.origin;
      if (Array.isArray(n.trust?.allowedPeers)) {
        n.trust.allowedPeers = [...new Set(n.trust.allowedPeers.map((u) => new URL(u).origin))];
      }
    });

    // Deduplicate CALLERS array in bridge/*.js if two local origins collapsed to same origin
    const bridgeDir = path.join(dst, "bridge");
    for (const f of await readdir(bridgeDir)) {
      if (!f.endsWith(".js")) continue;
      const bp = path.join(bridgeDir, f);
      let code = await readFile(bp, "utf8");
      code = code.replace(
        new RegExp(`"${opts.origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}",\\s*"${opts.origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "g"),
        `"${opts.origin}"`,
      );
      await writeFile(bp, code, "utf8");
    }

    // Rewrite partner tool name references inside .hocon instructions so build_network.mjs emits 0 warnings
    const hoconPath = path.join(dst, `${site.network}.hocon`);
    const manifestPath = path.join(dst, "agent-manifest.json");
    const slug = opts.basePath.replace(/^\/+/, "").replace(/[^a-zA-Z0-9]+/g, "_");
    const toolNameByNet = {
      verimesh_desk: `${slug}_verimesh_desk`,
      nordgrid_compute: `${slug}_nordgrid_nordgrid_compute`,
      helios_ecoaudit: `${slug}_helios_helios_ecoaudit`,
    };
    let hoconText = await readFile(hoconPath, "utf8");
    for (const [netName, toolName] of Object.entries(toolNameByNet)) {
      if (netName === site.network) continue;
      // Replace bare tool-name mentions (not preceded by /, _, ", :, or alphanumeric) in instructions
      hoconText = hoconText.replace(new RegExp(`(?<![/\\w"-])${netName}(?![\\w-])`, "g"), toolName);
    }
    await writeFile(hoconPath, hoconText, "utf8");

    // Recompile .hocon -> .network.json + .well-known/nsdeploy*.json + bridge/action-bridge.html
    execFileSync(process.execPath, [opts.builder, hoconPath, "--manifest", manifestPath], { stdio: "inherit" });
    await rm(hoconPath, { force: true });

    // Rewrite site display links in index.html so clicking peer cards navigates to live subpaths
    const indexPath = path.join(dst, "index.html");
    let html = await readFile(indexPath, "utf8");
    html = html
      .replaceAll(`href="${opts.origin}"`, `href="${rootUrl}/"`)
      .replaceAll(`>${opts.origin}<`, `>${site.pageUrl}<`);
    await writeFile(indexPath, html, "utf8");

    console.log(`[gh-pages] Built ${site.folder} -> ${site.pageUrl} (${site.networkUrl})`);
  }
  console.log(`GitHub Pages bundle ready at ${opts.out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
