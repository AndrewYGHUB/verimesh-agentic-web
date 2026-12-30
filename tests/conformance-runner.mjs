// Automated Open Agentic Web MVP 0.3 conformance runner for all 3 VeriMesh origins.
// Spawns scripts/serve-all.mjs, runs upstream check_site.mjs (--local-site --scripted-only --json)
// on all 3 origins and check_partner.mjs across all federation peer pairs, asserts 0 FAIL
// (only S2 local HTTP WARN permitted locally), and shuts down child processes cleanly.

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const UPSTREAM_DIR = process.env.OAW_UPSTREAM_DIR || "/tmp/oaw-upstream-ref";
const CHECK_SITE = path.join(UPSTREAM_DIR, "conformance", "check_site.mjs");
const CHECK_PARTNER = path.join(UPSTREAM_DIR, "skills", "agentify-website", "scripts", "check_partner.mjs");

const ORIGINS = [
  { name: "verimesh-desk", url: "http://127.0.0.1:8080/", manifest: "http://127.0.0.1:8080/agent-manifest.json" },
  { name: "nordgrid-compute", url: "http://localhost:8081/", manifest: "http://localhost:8081/agent-manifest.json" },
  { name: "helios-ecoaudit", url: "http://[::1]:8083/", manifest: "http://[::1]:8083/agent-manifest.json" },
];

const PARTNER_PAIRS = [
  { partner: "http://localhost:8081/nordgrid_compute", caller: "http://127.0.0.1:8080" },
  { partner: "http://[::1]:8083/helios_ecoaudit", caller: "http://127.0.0.1:8080" },
  { partner: "http://127.0.0.1:8080/verimesh_desk", caller: "http://localhost:8081" },
  { partner: "http://[::1]:8083/helios_ecoaudit", caller: "http://localhost:8081" },
  { partner: "http://127.0.0.1:8080/verimesh_desk", caller: "http://[::1]:8083" },
  { partner: "http://localhost:8081/nordgrid_compute", caller: "http://[::1]:8083" },
];

function detectChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome Dev.app/Contents/MacOS/Google Chrome Dev",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("No Chrome or Chromium binary found. Set CHROME_PATH and retry.");
}

async function waitForOrigins(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ready = await Promise.all(
      ORIGINS.map(async (item) => {
        try {
          const res = await fetch(item.manifest);
          return res.ok;
        } catch {
          return false;
        }
      }),
    );
    if (ready.every(Boolean)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for serve-all.mjs three-origin servers to become ready.");
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function runCheckSite(origin, chromePath) {
  const args = [
    CHECK_SITE,
    origin.url,
    "--local-site",
    "--scripted-only",
    "--json",
    "--chrome",
    chromePath,
  ];
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  try {
    const res = await execFileAsync(process.execPath, args, {
      cwd: REPO_ROOT,
      maxBuffer: 10 * 1024 * 1024,
      timeout: 180000,
    });
    stdout = res.stdout;
    stderr = res.stderr;
  } catch (err) {
    exitCode = typeof err.code === "number" ? err.code : 1;
    stdout = err.stdout || "";
    stderr = err.stderr || err.message;
  }

  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error(`check_site.mjs produced non-JSON output for ${origin.name} (exit ${exitCode}): ${stderr || stdout}`);
  }

  const fails = (report.checks || []).filter((c) => c.status === "fail");
  const unexpectedWarns = (report.checks || []).filter(
    (c) => c.status === "warn" && c.code !== "S2" && c.id !== "site.https",
  );
  const s2Warn = (report.checks || []).filter((c) => c.status === "warn" && (c.code === "S2" || c.id === "site.https"));

  console.log(
    `[check_site] ${origin.name} (${origin.url}): result=${report.result} exit=${exitCode} checks=${report.checks?.length || 0} fails=${fails.length} s2_warn=${s2Warn.length} other_warns=${unexpectedWarns.length}`,
  );
  for (const f of fails) {
    console.error(`  FAIL ${f.code} ${f.id}: ${f.findings?.map((x) => x.message).join(" | ")}`);
  }
  for (const w of unexpectedWarns) {
    console.error(`  UNEXPECTED WARN ${w.code} ${w.id}: ${w.findings?.map((x) => x.message).join(" | ")}`);
  }

  const ok = exitCode === 0 && report.result === "PASS" && fails.length === 0 && unexpectedWarns.length === 0;
  return { origin: origin.name, ok, report, fails, unexpectedWarns };
}

async function runCheckPartner(pair) {
  const args = [CHECK_PARTNER, pair.partner, "--origin", pair.caller];
  try {
    const res = await execFileAsync(process.execPath, args, {
      cwd: REPO_ROOT,
      maxBuffer: 4 * 1024 * 1024,
      timeout: 30000,
    });
    console.log(`[check_partner] PASS ${pair.caller} -> ${pair.partner}`);
    return { pair, ok: true, output: res.stdout };
  } catch (err) {
    console.error(`[check_partner] FAIL ${pair.caller} -> ${pair.partner}: ${err.stdout || err.stderr || err.message}`);
    return { pair, ok: false, output: err.stdout || err.stderr || err.message };
  }
}

async function main() {
  if (!fs.existsSync(CHECK_SITE)) {
    throw new Error(`Upstream check_site.mjs not found at ${CHECK_SITE}. Set OAW_UPSTREAM_DIR.`);
  }
  if (!fs.existsSync(CHECK_PARTNER)) {
    throw new Error(`Upstream check_partner.mjs not found at ${CHECK_PARTNER}. Set OAW_UPSTREAM_DIR.`);
  }
  const chromePath = detectChrome();
  console.log(`Using Chrome: ${chromePath}`);

  const server = spawn(process.execPath, [path.join(REPO_ROOT, "scripts", "serve-all.mjs")], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverStderr = "";
  server.stderr.on("data", (chunk) => {
    serverStderr += chunk.toString();
  });

  try {
    await waitForOrigins(15000);
    const siteResults = [];
    for (const origin of ORIGINS) {
      siteResults.push(await runCheckSite(origin, chromePath));
    }
    const partnerResults = [];
    for (const pair of PARTNER_PAIRS) {
      partnerResults.push(await runCheckPartner(pair));
    }

    const allOk = siteResults.every((r) => r.ok) && partnerResults.every((r) => r.ok);
    console.log(`\nConformance summary: sites=${siteResults.filter((r) => r.ok).length}/${siteResults.length} partners=${partnerResults.filter((r) => r.ok).length}/${partnerResults.length} overall=${allOk ? "PASS" : "FAIL"}`);
    if (!allOk) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`Conformance runner error: ${error.message}`);
    if (serverStderr.trim()) console.error(`serve-all stderr:\n${serverStderr}`);
    process.exitCode = 1;
  } finally {
    await stopServer(server);
  }
}

await main();
