// VeriMesh cross-origin integration, schema isomorphism, cryptographic audit,
// sly_data isolation, CSS layout contract, zero-CDN, and binary cleanliness tests.
// Covers RTM TC-02, TC-03, TC-07, TC-08, TC-09, TC-13, TC-14, TC-15, TC-16.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SITES_DIR = path.join(REPO_ROOT, "sites");
const SCHEMAS_DIR = path.join(REPO_ROOT, "contracts", "schemas");
const ALL_SITES = ["verimesh-desk", "nordgrid-compute", "helios-ecoaudit"];

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

async function loadHoconParser() {
  const upstreamBase = process.env.OAW_UPSTREAM_DIR || "/tmp/oaw-upstream-ref";
  const candidates = [
    path.join(SITES_DIR, "verimesh-desk", "runtime", "hocon.js"),
    path.join(SITES_DIR, "nordgrid-compute", "runtime", "hocon.js"),
    path.join(SITES_DIR, "helios-ecoaudit", "runtime", "hocon.js"),
    path.join(upstreamBase, "skills", "agentify-website", "runtime", "hocon.js"),
  ];
  const resolved = candidates.find((p) => fs.existsSync(p));
  assert.ok(resolved, `Could not locate runtime/hocon.js in: ${candidates.join(", ")}`);
  const mod = await import(pathToFileURL(resolved).href);
  return mod.parseHocon;
}

function walkFiles(dir, predicate = () => true) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, predicate));
    } else if (entry.isFile() && predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

async function importActionDefinitions(modulePath) {
  const mod = await import(`${pathToFileURL(modulePath).href}?t=${Date.now()}-${Math.random()}`);
  assert.equal(typeof mod.registerActions, "function", `${modulePath} must export registerActions`);
  const defs = new Map();
  mod.registerActions({
    register(def) {
      defs.set(def.name, def);
    },
  });
  return defs;
}

function assertMatchesSimpleSchema(obj, schema, label) {
  assert.equal(typeof obj, "object", `${label} must be an object`);
  assert.ok(obj !== null && !Array.isArray(obj), `${label} must be a plain object`);
  for (const req of schema.required || []) {
    assert.ok(Object.hasOwn(obj, req), `${label} missing required property "${req}"`);
  }
  if (schema.additionalProperties === false) {
    const allowed = new Set(Object.keys(schema.properties || {}));
    for (const key of Object.keys(obj)) {
      assert.ok(allowed.has(key), `${label} contains unexpected property "${key}"`);
    }
  }
  for (const [key, prop] of Object.entries(schema.properties || {})) {
    if (!Object.hasOwn(obj, key)) continue;
    const val = obj[key];
    if (prop.const !== undefined) {
      assert.equal(val, prop.const, `${label}.${key} must equal ${prop.const}`);
    }
    if (prop.enum) {
      assert.ok(prop.enum.includes(val), `${label}.${key}="${val}" not in enum`);
    }
    if (prop.pattern) {
      assert.match(String(val), new RegExp(prop.pattern), `${label}.${key} failed pattern ${prop.pattern}`);
    }
    if (prop.type === "integer") {
      assert.ok(Number.isInteger(val), `${label}.${key} must be integer`);
    } else if (prop.type === "number") {
      assert.equal(typeof val, "number", `${label}.${key} must be number`);
    } else if (prop.type === "string") {
      assert.equal(typeof val, "string", `${label}.${key} must be string`);
    } else if (prop.type === "array") {
      assert.ok(Array.isArray(val), `${label}.${key} must be array`);
    }
  }
}

function scanForSlyWildcards(node, trail = "$") {
  const violations = [];
  if (!node || typeof node !== "object") return violations;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => violations.push(...scanForSlyWildcards(item, `${trail}[${idx}]`)));
    return violations;
  }
  for (const [key, value] of Object.entries(node)) {
    const here = `${trail}.${key}`;
    if (key === "sly_data") {
      if (value === true || value === "*") {
        violations.push(`${here} uses wildcard ${JSON.stringify(value)}`);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (item === "*" || item === true) {
            violations.push(`${here} contains wildcard element ${JSON.stringify(item)}`);
          }
        }
      } else if (value && typeof value === "object") {
        for (const [sk, sv] of Object.entries(value)) {
          if (sk === "*" || sv === "*") {
            violations.push(`${here}.${sk} uses wildcard`);
          }
        }
      }
    } else {
      violations.push(...scanForSlyWildcards(value, here));
    }
  }
  return violations;
}

test("TC-02: verimesh-desk network enforces 3-agent least-privilege isolation", async () => {
  const netJsonPath = path.join(SITES_DIR, "verimesh-desk", "verimesh_desk.network.json");
  const hoconPath = path.join(SITES_DIR, "verimesh-desk", "verimesh_desk.hocon");
  let net;
  if (fs.existsSync(netJsonPath)) {
    net = readJson(netJsonPath);
  } else {
    const parseHocon = await loadHoconParser();
    net = parseHocon(fs.readFileSync(hoconPath, "utf8"));
  }

  const llmAgents = (net.tools || []).filter((t) => typeof t.instructions === "string");
  const byName = new Map(llmAgents.map((a) => [a.name, a]));

  assert.equal(llmAgents.length, 3, "verimesh_desk must define exactly 3 LLM agents");
  for (const requiredAgent of ["verimesh_concierge", "procurement_negotiator", "settlement_executor"]) {
    assert.ok(byName.has(requiredAgent), `Missing required agent "${requiredAgent}"`);
  }

  const conciergeTools = byName.get("verimesh_concierge").tools || [];
  const negotiatorTools = byName.get("procurement_negotiator").tools || [];
  const executorTools = byName.get("settlement_executor").tools || [];

  for (const forbidden of ["website_commit_settlement", "website_revoke_settlement"]) {
    assert.ok(!conciergeTools.includes(forbidden), `verimesh_concierge must NOT have ${forbidden}`);
    assert.ok(!negotiatorTools.includes(forbidden), `procurement_negotiator must NOT have ${forbidden}`);
    assert.ok(executorTools.includes(forbidden), `settlement_executor MUST own ${forbidden}`);
  }
});

test("TC-03: three-origin site-actions.js and bridge/bridge-actions.js share exact read inputSchemas", async () => {
  const expectedSharedReads = {
    "verimesh-desk": ["get_desk_state", "get_governance_policies", "evaluate_policy_fit"],
    "nordgrid-compute": ["get_provider_state", "search_clusters", "issue_signed_quote"],
    "helios-ecoaudit": ["get_auditor_state", "issue_signed_quote", "audit_signed_quote"],
  };

  for (const site of ALL_SITES) {
    const siteDefs = await importActionDefinitions(path.join(SITES_DIR, site, "site-actions.js"));
    const bridgeDefs = await importActionDefinitions(path.join(SITES_DIR, site, "bridge", "bridge-actions.js"));

    for (const actionName of expectedSharedReads[site]) {
      assert.ok(siteDefs.has(actionName), `${site}/site-actions.js missing ${actionName}`);
      assert.ok(bridgeDefs.has(actionName), `${site}/bridge/bridge-actions.js missing ${actionName}`);
      assert.equal(siteDefs.get(actionName).availability || "local-only", "local-only");
      assert.equal(bridgeDefs.get(actionName).availability, "bridge");
      assert.equal(bridgeDefs.get(actionName).effect, "read");
      assert.deepStrictEqual(
        bridgeDefs.get(actionName).inputSchema,
        siteDefs.get(actionName).inputSchema,
        `${site} action "${actionName}" inputSchema must be 100% isomorphic between site and bridge`,
      );
    }
  }

  // Verify irreversible cross-origin window bridges on Origin 2 & Origin 3.
  const ngBridge = await importActionDefinitions(path.join(SITES_DIR, "nordgrid-compute", "bridge", "bridge-actions.js"));
  const ngLock = ngBridge.get("lock_capacity_reservation");
  assert.ok(ngLock, "nordgrid-compute bridge must register lock_capacity_reservation");
  assert.equal(ngLock.effect, "irreversible");
  assert.equal(ngLock.availability, "bridge");
  assert.equal(ngLock.confirmsInWindow, true);
  assert.deepStrictEqual(ngLock.callerOrigins, ["http://127.0.0.1:8080"]);
  assert.deepStrictEqual(ngLock.slyData?.writes, ["nordgrid_reservation_token"]);
  assert.ok(!Object.hasOwn(ngLock.inputSchema.properties, "buyerEmail"), "Bridge lock must not accept buyerEmail PII");

  const hlBridge = await importActionDefinitions(path.join(SITES_DIR, "helios-ecoaudit", "bridge", "bridge-actions.js"));
  const hlEscrow = hlBridge.get("open_arbitration_escrow");
  assert.ok(hlEscrow, "helios-ecoaudit bridge must register open_arbitration_escrow");
  assert.equal(hlEscrow.effect, "irreversible");
  assert.equal(hlEscrow.availability, "bridge");
  assert.equal(hlEscrow.confirmsInWindow, true);
  assert.deepStrictEqual(hlEscrow.callerOrigins, ["http://127.0.0.1:8080"]);
  assert.deepStrictEqual(hlEscrow.slyData?.writes, ["escrow_receipt_id"]);
  assert.ok(!Object.hasOwn(hlEscrow.inputSchema.properties, "buyerEmail"), "Bridge escrow must not accept buyerEmail PII");
});

test("TC-07: price drift and cancellation fee drift are strictly rejected without mutating state", async () => {
  const quoteEngine = await import(pathToFileURL(path.join(SITES_DIR, "nordgrid-compute/js/quote-engine.js")).href);
  const policyGuardPath = fs.existsSync(path.join(REPO_ROOT, "packages/oaw-trust-kit/policy-guard.js"))
    ? path.join(REPO_ROOT, "packages/oaw-trust-kit/policy-guard.js")
    : path.join(SITES_DIR, "nordgrid-compute/kit/policy-guard.js");
  const { checkPriceDrift } = await import(pathToFileURL(policyGuardPath).href);

  const issued = await quoteEngine.issueSignedQuote({
    clusterId: "oslo-hydro-h100",
    gpuHours: 100,
    startDate: "2027-02-15",
    priorityTier: "reserved-sla",
  });
  assert.equal(issued.ok, true);
  const q = issued.signedQuote;

  // Drift by +1 cent must be rejected cleanly.
  const drifted = await quoteEngine.lockCapacityReservation({
    quoteId: q.quoteId,
    clusterId: q.clusterId,
    gpuHours: q.gpuHours,
    startDate: q.startDate,
    priorityTier: q.priorityTier,
    expectedTotalCents: q.totalCents + 1,
    buyerOrg: "Aurora Climate Labs AB",
    buyerEmail: "ops@aurora-labs.example",
  });
  assert.equal(drifted.ok, false);
  assert.match(drifted.reason, /drift/i);

  // Exact match succeeds and produces valid NGR- receipt.
  const exact = await quoteEngine.lockCapacityReservation({
    quoteId: q.quoteId,
    clusterId: q.clusterId,
    gpuHours: q.gpuHours,
    startDate: q.startDate,
    priorityTier: q.priorityTier,
    expectedTotalCents: q.totalCents,
    buyerOrg: "Aurora Climate Labs AB",
    buyerEmail: "ops@aurora-labs.example",
  });
  assert.equal(exact.ok, true);
  assertMatchesSimpleSchema(exact.receipt, readJson(path.join(SCHEMAS_DIR, "verifiable-receipt.schema.json")), "NGR receipt");

  // Cancellation fee drift check via policy-guard checkPriceDrift.
  const feeMatch = checkPriceDrift(exact.receipt.cancellationFeeCents, exact.receipt.cancellationFeeCents);
  assert.equal(feeMatch.drifted === true || feeMatch.ok === false, false, "Exact cancellation fee must not flag drift");
  const feeDrifted = checkPriceDrift(exact.receipt.cancellationFeeCents, exact.receipt.cancellationFeeCents + 250);
  assert.equal(feeDrifted.drifted === true || feeDrifted.ok === false, true, "Changed cancellation fee must flag drift");
});

test("TC-08: zero sly_data wildcards across all HOCON and compiled network.json files", async () => {
  const parseHocon = await loadHoconParser();

  const networkFiles = walkFiles(SITES_DIR, (f) => f.endsWith(".hocon") || f.endsWith(".network.json"));
  assert.ok(networkFiles.length >= 3, "Expected network definition files across all 3 origins");

  for (const file of networkFiles) {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = file.endsWith(".json") ? JSON.parse(raw) : parseHocon(raw);
    const violations = scanForSlyWildcards(parsed);
    assert.deepStrictEqual(violations, [], `${path.relative(REPO_ROOT, file)} has forbidden sly_data wildcards`);
  }
});

test("TC-09: all three origins publish valid A2A v0.3 agent-card.json and NANDA nanda-agent.json", () => {
  for (const site of ALL_SITES) {
    const cardPath = path.join(SITES_DIR, site, ".well-known", "agent-card.json");
    const nandaPath = path.join(SITES_DIR, site, ".well-known", "nanda-agent.json");
    const manifestPath = path.join(SITES_DIR, site, "agent-manifest.json");

    assert.ok(fs.existsSync(cardPath), `Missing ${cardPath}`);
    assert.ok(fs.existsSync(nandaPath), `Missing ${nandaPath}`);

    const card = readJson(cardPath);
    const nanda = readJson(nandaPath);
    const manifest = readJson(manifestPath);

    assert.equal(typeof card.protocolVersion, "string");
    assert.ok(card.protocolVersion.startsWith("0.3"), `${site} agent-card must target A2A v0.3`);
    assert.equal(typeof card.name, "string");
    assert.equal(typeof card.url, "string");
    assert.ok(Array.isArray(card.skills) && card.skills.length >= 1, `${site} agent-card needs skills`);

    assert.equal(typeof nanda.name, "string");
    assert.equal(typeof nanda.origin, "string");
    assert.ok(Array.isArray(nanda.capabilities) && nanda.capabilities.length >= 1, `${site} nanda-agent needs capabilities`);
    for (const tool of manifest.actions.agentTools) {
      assert.ok(
        nanda.capabilities.includes(tool) || card.skills.some((s) => s.id === tool),
        `${site} discovery docs should cover agentTool "${tool}"`,
      );
    }
  }
});

test("TC-13: zero external CDN links across all sites and packages", () => {
  const targets = [
    ...walkFiles(SITES_DIR, (f) => /\.(html|css|js|mjs)$/i.test(f) && !f.includes(`${path.sep}runtime${path.sep}`)),
    ...walkFiles(path.join(REPO_ROOT, "packages"), (f) => /\.(html|css|js|mjs)$/i.test(f)),
  ];
  const forbiddenPatterns = [
    /<script[^>]+src=["']https?:\/\//i,
    /<link[^>]+href=["']https?:\/\//i,
    /@import\s+url\(["']?https?:\/\//i,
    /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i,
  ];
  for (const file of targets) {
    const content = fs.readFileSync(file, "utf8");
    for (const re of forbiddenPatterns) {
      assert.doesNotMatch(content, re, `External CDN dependency detected in ${path.relative(REPO_ROOT, file)}`);
    }
  }
});

test("TC-14: all site stylesheets enforce minmax(0, 1fr) and overflow protection", () => {
  for (const site of ALL_SITES) {
    const cssPath = path.join(SITES_DIR, site, "styles.css");
    assert.ok(fs.existsSync(cssPath), `Missing ${cssPath}`);
    const css = fs.readFileSync(cssPath, "utf8");

    const gridLines = css.match(/grid-template-columns\s*:[^;]+;/gi) || [];
    assert.ok(gridLines.length > 0, `${site}/styles.css must define responsive grid-template-columns`);
    for (const decl of gridLines) {
      // Strip valid minmax(..., 1fr) tokens before checking for bare 1fr.
      const stripped = decl.replace(/minmax\([^)]*\)/gi, "");
      assert.doesNotMatch(
        stripped,
        /\b1fr\b/i,
        `${site}/styles.css uses bare 1fr without minmax(0, 1fr): ${decl}`,
      );
    }
    assert.match(css, /min-width\s*:\s*0/i, `${site}/styles.css must include min-width: 0`);
    assert.match(css, /overflow-wrap\s*:\s*anywhere|word-break\s*:\s*break-word/i, `${site}/styles.css must include overflow-wrap protection`);
  }
});

test("TC-15: cross-origin end-to-end flow — NordGrid quote -> Helios offline audit PASS -> 1-cent tamper REJECT -> HLE escrow", async () => {
  const quoteEngine = await import(pathToFileURL(path.join(SITES_DIR, "nordgrid-compute/js/quote-engine.js")).href);
  const auditEngine = await import(pathToFileURL(path.join(SITES_DIR, "helios-ecoaudit/js/audit-engine.js")).href);
  const quoteSchema = readJson(path.join(SCHEMAS_DIR, "signed-quote.schema.json"));
  const receiptSchema = readJson(path.join(SCHEMAS_DIR, "verifiable-receipt.schema.json"));

  // 1. NordGrid signs a deterministic quote for Lulea B200.
  const issued = await quoteEngine.issueSignedQuote({
    clusterId: "lulea-hydro-b200",
    gpuHours: 120,
    startDate: "2027-03-10",
    priorityTier: "reserved-sla",
  });
  assert.equal(issued.ok, true);
  assertMatchesSimpleSchema(issued.signedQuote, quoteSchema, "NordGrid signedQuote");
  assert.match(issued.signedQuote.quoteId, /^NGQ-/);

  // 2. HeliosGrid independently audits the cross-origin NordGrid quote offline.
  const passReport = await auditEngine.auditSignedQuote({
    signedQuote: issued.signedQuote,
    maxBudgetCents: 100000,
    maxCarbonGPerKwh: 20,
    requiredCompliance: ["EU-GDPR", "ISO-27001", "Zero-Egress"],
    requireAuditPass: true,
  });
  assert.equal(passReport.ok, true);
  assert.equal(passReport.signatureValid, true);
  assert.equal(passReport.notExpired, true);
  assert.equal(passReport.arithmeticValid, true);
  assert.equal(passReport.policyPassed, true);
  assert.equal(passReport.auditPassed, true);
  assert.equal(passReport.verdict, "PASS");

  // 3. Tamper totalCents by +1 cent -> HeliosGrid MUST reject immediately.
  const tamperedQuote = {
    ...issued.signedQuote,
    totalCents: issued.signedQuote.totalCents + 1,
  };
  const rejectReport = await auditEngine.auditSignedQuote({
    signedQuote: tamperedQuote,
    maxBudgetCents: 100000,
    maxCarbonGPerKwh: 20,
    requiredCompliance: ["EU-GDPR", "ISO-27001"],
    requireAuditPass: true,
  });
  assert.equal(rejectReport.ok, true);
  assert.equal(rejectReport.signatureValid, false);
  assert.equal(rejectReport.auditPassed, false);
  assert.equal(rejectReport.verdict, "REJECT");

  // 4. Open verifiable arbitration escrow on HeliosGrid for the verified NordGrid quote.
  const escrow = await auditEngine.openArbitrationEscrow({
    quoteId: issued.signedQuote.quoteId,
    providerId: "nordgrid_compute",
    clusterId: issued.signedQuote.clusterId,
    gpuHours: issued.signedQuote.gpuHours,
    expectedTotalCents: issued.signedQuote.totalCents,
    carbonCapGPerKwh: 20,
    disputeWindowHours: 72,
    buyerOrg: "Aurora Climate Labs AB",
    buyerEmail: "legal@aurora-labs.example",
  });
  assert.equal(escrow.ok, true);
  assert.match(escrow.receipt.receiptId, /^HLE-/);
  assert.equal(typeof escrow.escrowToken, "string");
  assert.match(escrow.escrowToken, /^HLET-[A-Z0-9]+-[A-F0-9]{12}$/);
  assert.notEqual(escrow.escrowToken, escrow.receipt.receiptId, "Private escrowToken must be independent of public receiptId");
  assert.ok(!JSON.stringify(escrow.receipt).includes(escrow.escrowToken), "Public receipt must not leak private escrowToken");
  assert.ok(!JSON.stringify(escrow.escrowSummary).includes(escrow.escrowToken), "Public escrowSummary must not leak private escrowToken");
  const escrowWindowSrc = fs.readFileSync(path.join(SITES_DIR, "helios-ecoaudit", "bridge", "escrow-window.js"), "utf8");
  assert.match(escrowWindowSrc, /escrow_receipt_id:\s*res\.escrowToken/, "escrow-window.js must write private res.escrowToken into sly_data.escrow_receipt_id");
  assertMatchesSimpleSchema(escrow.receipt, receiptSchema, "Helios HLE receipt");
  const verifyEscrow = await quoteEngine.verifyNordGridEnvelope(escrow.receipt);
  assert.equal(verifyEscrow.valid, true, "HLE escrow receipt must pass offline ECDSA verification");
});

test("TC-07/TC-08/TC-15: SettlementLedger commitSettlement, sly_data SHA-256 digest binding, and revokeSettlement fee-drift guard", async () => {
  const { SettlementLedger } = await import(pathToFileURL(path.join(SITES_DIR, "verimesh-desk/js/settlement-ledger.js")).href);
  const { canonicalJson, sha256Hex, verifyEnvelope } = await import(pathToFileURL(path.join(REPO_ROOT, "packages/oaw-trust-kit/crypto-receipt.js")).href);
  const quoteEngine = await import(pathToFileURL(path.join(SITES_DIR, "nordgrid-compute/js/quote-engine.js")).href);
  const auditEngine = await import(pathToFileURL(path.join(SITES_DIR, "helios-ecoaudit/js/audit-engine.js")).href);
  const receiptSchema = readJson(path.join(SCHEMAS_DIR, "verifiable-receipt.schema.json"));

  let fakeNowMs = Date.now();
  const ledger = new SettlementLedger({
    storage: null,
    identityStorageKey: `test-ledger-id-${Date.now()}`,
    nowFn: () => new Date(fakeNowMs),
  });
  await ledger.init();
  const initialCount = ledger.listReceipts().length;

  const issued = await quoteEngine.issueSignedQuote({
    clusterId: "oslo-hydro-h100",
    gpuHours: 100,
    startDate: "2027-03-10",
    priorityTier: "reserved-sla",
  });
  assert.equal(issued.ok, true);
  const signedQuote = issued.signedQuote;

  const ngLock = await quoteEngine.lockCapacityReservation({
    quoteId: signedQuote.quoteId,
    clusterId: signedQuote.clusterId,
    gpuHours: signedQuote.gpuHours,
    startDate: signedQuote.startDate,
    priorityTier: signedQuote.priorityTier,
    expectedTotalCents: signedQuote.totalCents,
    buyerOrg: "Aurora Climate Labs AB",
    buyerEmail: "settlement@aurora-labs.example",
  });
  assert.equal(ngLock.ok, true);

  const hlEscrow = await auditEngine.openArbitrationEscrow({
    quoteId: signedQuote.quoteId,
    providerId: "nordgrid_compute",
    clusterId: signedQuote.clusterId,
    gpuHours: signedQuote.gpuHours,
    expectedTotalCents: signedQuote.totalCents,
    carbonCapGPerKwh: 20,
    disputeWindowHours: 72,
    buyerOrg: "Aurora Climate Labs AB",
    buyerEmail: "settlement@aurora-labs.example",
  });
  assert.equal(hlEscrow.ok, true);

  const baseCommitArgs = {
    quoteId: signedQuote.quoteId,
    providerId: signedQuote.providerId,
    clusterId: signedQuote.clusterId,
    gpuHours: signedQuote.gpuHours,
    expectedTotalCents: signedQuote.totalCents,
    carbonGPerKwh: signedQuote.carbonGPerKwh,
    buyerOrg: "Aurora Climate Labs AB",
    buyerEmail: "settlement@aurora-labs.example",
    signedQuote,
    policySnapshot: {
      maxBudgetCents: 100000,
      maxCarbonGPerKwh: 20,
      requiredCompliance: ["EU-GDPR", "ISO-27001"],
      requireAuditPass: true,
    },
  };

  // 1. Reject expectedTotalCents drift (+1 cent) without mutating ledger.
  const driftCommit = await ledger.commitSettlement({
    ...baseCommitArgs,
    expectedTotalCents: signedQuote.totalCents + 1,
  });
  assert.equal(driftCommit.ok, false);
  assert.equal(driftCommit.field, "expectedTotalCents");
  assert.equal(ledger.listReceipts().length, initialCount);

  // 2. Reject 1-cent tampered signedQuote (ECDSA verification failure) without mutating ledger.
  const tamperedQuote = { ...signedQuote, totalCents: signedQuote.totalCents + 1 };
  const tamperCommit = await ledger.commitSettlement({
    ...baseCommitArgs,
    expectedTotalCents: tamperedQuote.totalCents,
    signedQuote: tamperedQuote,
  });
  assert.equal(tamperCommit.ok, false);
  assert.equal(tamperCommit.field, "signedQuote");
  assert.equal(ledger.listReceipts().length, initialCount);

  // 3. Valid commit with both private sly_data tokens binds SHA-256 auditDigest and never leaks plaintext tokens.
  const committed = await ledger.commitSettlement(baseCommitArgs, {
    slyData: {
      nordgrid_reservation_token: ngLock.reservationToken,
      escrow_receipt_id: hlEscrow.escrowToken,
    },
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.privateTokenBindingsCount, 2);
  assert.match(committed.receipt.receiptId, /^VMR-/);
  assert.equal(committed.receipt.status, "committed");
  assertMatchesSimpleSchema(committed.receipt, receiptSchema, "VMR commit receipt");

  const expectedDigest = `sha256:${await sha256Hex(canonicalJson({
    quoteId: signedQuote.quoteId,
    providerId: signedQuote.providerId,
    clusterId: signedQuote.clusterId,
    totalCents: signedQuote.totalCents,
    quoteIntentHash: signedQuote.intentHashSha256,
    nordgridReservationTokenSha256: await sha256Hex(ngLock.reservationToken),
    escrowReceiptIdSha256: await sha256Hex(hlEscrow.escrowToken),
  }))}`;
  assert.equal(committed.receipt.auditDigest, expectedDigest);

  const commitSerialized = JSON.stringify(committed);
  assert.ok(!commitSerialized.includes(ngLock.reservationToken), "commitSettlement output must never echo nordgrid_reservation_token");
  assert.ok(!commitSerialized.includes(hlEscrow.escrowToken), "commitSettlement output must never echo escrow_receipt_id");

  const verifiedCommit = await verifyEnvelope(committed.receipt);
  assert.equal(verifiedCommit.ok, true, "Committed VMR receipt must pass offline ECDSA verification");

  // 4. Advance clock by 48 hours so 10% cancellation fee applies; verify fee-drift rejection then valid revoke.
  fakeNowMs += 48 * 3600 * 1000;
  const expectedFee10Pct = Math.round(signedQuote.totalCents * 0.1);
  const feeDriftRevoke = await ledger.revokeSettlement({
    receiptId: committed.receipt.receiptId,
    buyerEmail: "settlement@aurora-labs.example",
    expectedFeeCents: 0,
    reason: "Workload cancelled after 48h",
  });
  assert.equal(feeDriftRevoke.ok, false);
  assert.equal(feeDriftRevoke.field, "expectedFeeCents");
  assert.equal((await ledger.lookupSettlement(committed.receipt.receiptId, "settlement@aurora-labs.example")).status, "committed");

  const revoked = await ledger.revokeSettlement({
    receiptId: committed.receipt.receiptId,
    buyerEmail: "settlement@aurora-labs.example",
    expectedFeeCents: expectedFee10Pct,
    reason: "Workload rescheduled after 48h",
  });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.receipt.actionType, "settlement_revoke");
  assert.equal(revoked.receipt.status, "revoked");
  assert.equal(revoked.receipt.cancellationFeeCents, expectedFee10Pct);
  assertMatchesSimpleSchema(revoked.receipt, receiptSchema, "VMR revoke receipt");
  const verifiedRevoke = await verifyEnvelope(revoked.receipt);
  assert.equal(verifiedRevoke.ok, true, "Revoked VMR receipt must pass offline ECDSA verification");
});

test("TC-16: zero illegal ASCII control bytes and zero host home-path leaks", () => {
  const dirs = ["contracts", "packages", "scripts", "sites", "tests"].map((d) => path.join(REPO_ROOT, d));
  const textExts = new Set([".md", ".json", ".hocon", ".js", ".mjs", ".html", ".css", ".svg", ".txt"]);
  const hostLeakRe = new RegExp("(" + ["/", "Users/"].join("") + "|" + ["/", "home/"].join("") + ")[A-Za-z0-9._-]+/");

  for (const dir of dirs) {
    for (const file of walkFiles(dir, (f) => textExts.has(path.extname(f).toLowerCase()))) {
      const buf = fs.readFileSync(file);
      for (let i = 0; i < buf.length; i += 1) {
        const b = buf[i];
        const illegal = (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f;
        assert.equal(illegal, false, `Illegal ASCII control byte 0x${b.toString(16)} at offset ${i} in ${path.relative(REPO_ROOT, file)}`);
      }
      if (!file.includes(`${path.sep}runtime${path.sep}`)) {
        const text = buf.toString("utf8");
        assert.doesNotMatch(text, hostLeakRe, `Host home directory path leaked in ${path.relative(REPO_ROOT, file)}`);
      }
    }
  }
});
