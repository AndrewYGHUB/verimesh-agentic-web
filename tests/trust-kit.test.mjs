/**
 * Deterministic unit tests for packages/oaw-trust-kit and build helpers.
 * Covers RTM TC-04 (CRUSE compatibility), TC-05 (WebCrypto ECDSA & tamper rejection),
 * and TC-06 (Policy guard & price-drift boundaries).
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  canonicalJson,
  generateSigningIdentity,
  getOrCreateSiteIdentity,
  sha256Hex,
  signEnvelope,
  verifyEnvelope,
} from "../packages/oaw-trust-kit/crypto-receipt.js";
import {
  DEFAULT_POLICY,
  checkPriceDrift,
  evaluateQuotePolicy,
  rankQuotesByPolicy,
} from "../packages/oaw-trust-kit/policy-guard.js";
import {
  buildProcurementIntakeForm,
  buildQuoteComparisonPresentation,
  buildReceiptInfoPresentation,
} from "../packages/oaw-trust-kit/cruse-builders.js";
import { inspectProtocolArtifacts } from "../packages/oaw-trust-kit/trust-inspector.js";
import { deploymentHeaders } from "../scripts/build-deployment.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadOfficialCruse() {
  const upstreamBase = process.env.OAW_UPSTREAM_DIR || "/tmp/oaw-upstream-ref";
  const candidates = [
    path.join(upstreamBase, "skills", "agentify-website", "runtime", "cruse.js"),
    path.join(REPO_ROOT, "sites", "verimesh-desk", "runtime", "cruse.js"),
  ];
  const resolved = candidates.find((p) => existsSync(p));
  assert.ok(resolved, `Could not locate runtime/cruse.js in: ${candidates.join(", ")}`);
  return import(pathToFileURL(resolved).href);
}

function makeSampleQuote(overrides = {}) {
  return {
    schemaVersion: "oaw-quote/1.0",
    quoteId: "NGQ-84A2F9C1",
    providerId: "nordgrid_compute",
    providerName: "NordGrid Compute Exchange",
    providerOrigin: "https://nordgrid-compute.pages.dev",
    clusterId: "no-west-hydro-01",
    gpuModel: "H100-SXM",
    gpuHours: 500,
    startDate: "2027-01-15",
    priorityTier: "reserved-sla",
    region: "NO-West",
    energySource: "100% Norwegian Hydro",
    complianceTags: ["EU-GDPR", "ISO-27001", "RE100-Verified"],
    carbonGPerKwh: 12,
    totalCarbonKg: 4.2,
    unitRateCents: 290,
    subtotalCents: 145000,
    greenCertFeeCents: 2500,
    totalCents: 147500,
    slaUptimePct: 99.95,
    issuedAt: "2026-12-30T08:00:00.000Z",
    expiresAt: "2026-12-31T08:00:00.000Z",
    ...overrides,
  };
}

function makeSampleReceipt(overrides = {}) {
  return {
    schemaVersion: "oaw-receipt/1.0",
    receiptId: "VMR-91K4D2P8",
    actionType: "settlement_commit",
    status: "committed",
    quoteId: "NGQ-84A2F9C1",
    providerId: "nordgrid_compute",
    clusterId: "no-west-hydro-01",
    gpuHours: 500,
    buyerOrg: "Aurora Climate Labs",
    buyerEmail: "procurement@aurora-climate.example",
    totalCents: 147500,
    cancellationFeeCents: 14750,
    carbonGPerKwh: 12,
    totalCarbonKg: 4.2,
    policySnapshot: {
      maxBudgetCents: 250000,
      maxCarbonGPerKwh: 30,
      requiredCompliance: ["EU-GDPR", "ISO-27001"],
      preferredRegions: ["NO-West", "IS-Reykjavik"],
      requireAuditPass: true,
    },
    auditDigest: "a".repeat(64),
    issuedAt: "2026-12-30T08:15:00.000Z",
    ...overrides,
  };
}

describe("TC-05: WebCrypto ECDSA P-256 signing & tamper-evident verification", () => {
  it("produces deterministic canonical JSON independent of key insertion order", () => {
    const a = { z: 1, a: { d: true, b: -0, c: [1, undefined, { y: 2, x: 3 }] }, ignored: undefined };
    const b = { a: { b: 0, c: [1, null, { x: 3, y: 2 }], d: true }, z: 1 };
    assert.equal(canonicalJson(a), canonicalJson(b));
    assert.equal(canonicalJson(a), '{"a":{"b":0,"c":[1,null,{"x":3,"y":2}],"d":true},"z":1}');
  });

  it("matches NIST SHA-256 reference vector", async () => {
    const digest = await sha256Hex("abc");
    assert.equal(digest, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("persists and reuses site identity by storageKey", async () => {
    const id1 = await getOrCreateSiteIdentity("test_verimesh_identity_key", "test-signer");
    const id2 = await getOrCreateSiteIdentity("test_verimesh_identity_key", "test-signer");
    assert.equal(id1.keyFingerprint, id2.keyFingerprint);
    assert.match(id1.keyFingerprint, /^[a-f0-9]{32}$/);
    assert.equal(id1.alg, "ECDSA-P256-SHA256");
  });

  it("signs and verifies a schema-compliant quote and rejects 1-cent or 1-gram tampering", async () => {
    const identity = await generateSigningIdentity("nordgrid-compute");
    const signedQuote = await signEnvelope(makeSampleQuote(), identity);

    assert.equal(signedQuote.signatureAlg, "ECDSA-P256-SHA256");
    assert.match(signedQuote.intentHashSha256, /^[a-f0-9]{64}$/);
    assert.match(signedQuote.keyFingerprint, /^[a-f0-9]{32}$/);
    assert.ok(signedQuote.signatureB64.length >= 40);
    assert.equal(signedQuote.publicKeyJwk.kty, "EC");
    assert.equal(signedQuote.publicKeyJwk.crv, "P-256");
    assert.equal(Object.hasOwn(signedQuote.publicKeyJwk, "d"), false);

    // Original verifies cleanly
    const ok = await verifyEnvelope(signedQuote);
    assert.equal(ok.ok, true);
    assert.equal(ok.keyFingerprint, signedQuote.keyFingerprint);
    assert.equal(ok.intentHashSha256, signedQuote.intentHashSha256);

    // Tamper +1 cent -> must fail
    const plusOneCent = { ...signedQuote, totalCents: signedQuote.totalCents + 1 };
    const centRes = await verifyEnvelope(plusOneCent);
    assert.equal(centRes.ok, false);
    assert.match(centRes.reason, /intentHashSha256 mismatch/i);

    // Tamper +1 gCO2e/kWh -> must fail
    const plusOneGram = { ...signedQuote, carbonGPerKwh: signedQuote.carbonGPerKwh + 1 };
    const gramRes = await verifyEnvelope(plusOneGram);
    assert.equal(gramRes.ok, false);
    assert.match(gramRes.reason, /intentHashSha256 mismatch/i);

    // Tamper +1 cent AND recompute intentHashSha256 without private key -> ECDSA verify must still fail
    const forgedPayload = { ...plusOneCent };
    delete forgedPayload.intentHashSha256;
    delete forgedPayload.signatureAlg;
    delete forgedPayload.signatureB64;
    delete forgedPayload.keyFingerprint;
    delete forgedPayload.publicKeyJwk;
    const forgedHash = await sha256Hex(canonicalJson(forgedPayload));
    const forgedEnvelope = { ...plusOneCent, intentHashSha256: forgedHash };
    const forgedRes = await verifyEnvelope(forgedEnvelope);
    assert.equal(forgedRes.ok, false);
    assert.match(forgedRes.reason, /ECDSA P-256/i);

    // Tamper keyFingerprint -> must fail
    const badFp = { ...signedQuote, keyFingerprint: "0".repeat(32) };
    const fpRes = await verifyEnvelope(badFp);
    assert.equal(fpRes.ok, false);
    assert.match(fpRes.reason, /fingerprint mismatch/i);

    // Tamper 1 character of signatureB64 -> must fail
    const flippedChar = signedQuote.signatureB64[0] === "A" ? "B" : "A";
    const badSig = { ...signedQuote, signatureB64: flippedChar + signedQuote.signatureB64.slice(1) };
    const sigRes = await verifyEnvelope(badSig);
    assert.equal(sigRes.ok, false);

    // Private key parameter `d` leaked into publicKeyJwk -> must fail
    const leakedD = { ...signedQuote, publicKeyJwk: { ...signedQuote.publicKeyJwk, d: "fake-private" } };
    const dRes = await verifyEnvelope(leakedD);
    assert.equal(dRes.ok, false);
  });

  it("signs and verifies a verifiable receipt and rejects cancellation fee tampering", async () => {
    const identity = await generateSigningIdentity("verimesh-desk");
    const signedReceipt = await signEnvelope(makeSampleReceipt(), identity);

    const ok = await verifyEnvelope(signedReceipt);
    assert.equal(ok.ok, true);

    const tamperedFee = { ...signedReceipt, cancellationFeeCents: signedReceipt.cancellationFeeCents + 1 };
    const fail = await verifyEnvelope(tamperedFee);
    assert.equal(fail.ok, false);
  });
});

describe("TC-06: Declarative policy guard, Pareto ranking & price-drift enforcement", () => {
  it("exposes valid DEFAULT_POLICY aligned with policy-envelope.schema.json", () => {
    assert.equal(Number.isInteger(DEFAULT_POLICY.maxBudgetCents), true);
    assert.equal(DEFAULT_POLICY.maxCarbonGPerKwh, 30);
    assert.deepEqual(DEFAULT_POLICY.requiredCompliance, ["EU-GDPR", "ISO-27001"]);
    assert.equal(DEFAULT_POLICY.requireAuditPass, true);
  });

  it("evaluates exact budget, carbon, compliance, preferred region & audit boundaries", () => {
    const policy = {
      maxBudgetCents: 150000,
      maxCarbonGPerKwh: 25,
      requiredCompliance: ["EU-GDPR", "ISO-27001"],
      preferredRegions: ["NO-West", "IS-Reykjavik"],
      requireAuditPass: true,
    };

    // Exact upper bounds with passing audit -> PASS
    const boundaryQuote = makeSampleQuote({ totalCents: 150000, carbonGPerKwh: 25 });
    const passRes = evaluateQuotePolicy(boundaryQuote, policy, { passed: true });
    assert.equal(passRes.passed, true);
    assert.equal(passRes.violations.length, 0);
    assert.equal(passRes.regionPreferred, true);
    assert.ok(passRes.paretoScore >= 0 && passRes.paretoScore <= 100);

    // +1 cent over budget -> BUDGET_EXCEEDED
    const overBudget = evaluateQuotePolicy(
      makeSampleQuote({ totalCents: 150001 }),
      policy,
      { passed: true },
    );
    assert.equal(overBudget.passed, false);
    assert.ok(overBudget.violations.some((v) => v.code === "BUDGET_EXCEEDED"));

    // +0.1 gCO2e/kWh over carbon cap -> CARBON_EXCEEDED
    const overCarbon = evaluateQuotePolicy(
      makeSampleQuote({ carbonGPerKwh: 25.1 }),
      policy,
      { passed: true },
    );
    assert.equal(overCarbon.passed, false);
    assert.ok(overCarbon.violations.some((v) => v.code === "CARBON_EXCEEDED"));

    // Missing required compliance tag -> COMPLIANCE_MISSING
    const missingCompliance = evaluateQuotePolicy(
      makeSampleQuote({ complianceTags: ["EU-GDPR"] }),
      policy,
      { passed: true },
    );
    assert.equal(missingCompliance.passed, false);
    assert.ok(missingCompliance.violations.some((v) => v.code === "COMPLIANCE_MISSING"));

    // Mandatory audit missing -> AUDIT_REQUIRED
    const noAudit = evaluateQuotePolicy(makeSampleQuote(), policy, null);
    assert.equal(noAudit.passed, false);
    assert.ok(noAudit.violations.some((v) => v.code === "AUDIT_REQUIRED"));

    // Mandatory audit failed -> AUDIT_FAILED
    const failedAudit = evaluateQuotePolicy(makeSampleQuote(), policy, { passed: false, reason: "Signature mismatch" });
    assert.equal(failedAudit.passed, false);
    assert.ok(failedAudit.violations.some((v) => v.code === "AUDIT_FAILED"));

    // requireAuditPass: false waives audit check
    const auditWaived = evaluateQuotePolicy(
      makeSampleQuote(),
      { ...policy, requireAuditPass: false },
      null,
    );
    assert.equal(auditWaived.passed, true);

    // Preferred region earns higher Pareto score than non-preferred region for identical specs
    const preferredRes = evaluateQuotePolicy(makeSampleQuote({ region: "NO-West" }), policy, { passed: true });
    const otherRes = evaluateQuotePolicy(makeSampleQuote({ region: "FR-South" }), policy, { passed: true });
    assert.equal(preferredRes.passed, true);
    assert.equal(otherRes.passed, true);
    assert.equal(otherRes.regionPreferred, false);
    assert.ok(preferredRes.paretoScore > otherRes.paretoScore);
  });

  it("ranks compliant quotes strictly above rejected quotes and supports Map/object audit lookups", () => {
    const qNord = makeSampleQuote({
      quoteId: "NGQ-00112233",
      totalCents: 145000,
      carbonGPerKwh: 10,
      region: "NO-West",
    });
    const qHelios = makeSampleQuote({
      quoteId: "HLQ-44556677",
      providerId: "helios_ecoaudit",
      providerName: "HeliosGrid EcoAudit",
      clusterId: "es-solar-02",
      totalCents: 162000,
      carbonGPerKwh: 24,
      region: "ES-Madrid",
    });
    const qOverBudget = makeSampleQuote({
      quoteId: "HLQ-99999999",
      totalCents: 320000,
      carbonGPerKwh: 5,
      region: "NO-West",
    });

    const audits = new Map([
      [qNord.quoteId, { passed: true }],
      [qHelios.quoteId, { verdict: "PASS" }],
      [qOverBudget.quoteId, { passed: true }],
    ]);

    const ranked = rankQuotesByPolicy([qOverBudget, qHelios, qNord], DEFAULT_POLICY, audits);
    assert.equal(ranked.evaluatedCount, 3);
    assert.equal(ranked.compliantCount, 2);
    assert.equal(ranked.recommended.quoteId, qNord.quoteId);
    assert.equal(ranked.ranked[0].quoteId, qNord.quoteId);
    assert.equal(ranked.ranked[1].quoteId, qHelios.quoteId);
    assert.equal(ranked.ranked[2].quoteId, qOverBudget.quoteId);
    assert.equal(ranked.ranked[2].passed, false);

    // When no quote passes policy, recommended is null
    const nonePass = rankQuotesByPolicy([qOverBudget], DEFAULT_POLICY, audits);
    assert.equal(nonePass.compliantCount, 0);
    assert.equal(nonePass.recommended, null);
  });

  it("enforces zero-tolerance price drift detection", () => {
    const exact = checkPriceDrift(147500, 147500);
    assert.equal(exact.ok, true);
    assert.equal(exact.deltaCents, 0);

    const plusOne = checkPriceDrift(147500, 147501);
    assert.equal(plusOne.ok, false);
    assert.equal(plusOne.deltaCents, 1);
    assert.match(plusOne.reason, /\+1 cents/);

    const minusOne = checkPriceDrift(147500, 147499);
    assert.equal(minusOne.ok, false);
    assert.equal(minusOne.deltaCents, -1);

    const invalid = checkPriceDrift(147500, Number.NaN);
    assert.equal(invalid.ok, false);
    assert.equal(invalid.deltaCents, null);
  });
});

describe("TC-04: CRUSE v1 presentation builders pass official runtime/cruse.js with 0 issues", () => {
  it("normalizes quote comparison (chart + table + choice) and empty fallback with 0 issues", async () => {
    const { normalizePresentation } = await loadOfficialCruse();
    const q1 = makeSampleQuote({ quoteId: "NGQ-11111111", totalCents: 147500, carbonGPerKwh: 12 });
    const q2 = makeSampleQuote({
      quoteId: "HLQ-22222222",
      providerId: "helios_ecoaudit",
      providerName: "HeliosGrid EcoAudit",
      clusterId: "fr-nuc-01",
      region: "FR-South",
      totalCents: 165000,
      carbonGPerKwh: 24,
    });
    const ranking = rankQuotesByPolicy(
      [q1, q2],
      DEFAULT_POLICY,
      { [q1.quoteId]: { passed: true }, [q2.quoteId]: { passed: true } },
    );

    const comparison = buildQuoteComparisonPresentation([q1, q2], ranking);
    const normalized = normalizePresentation(comparison);
    assert.deepEqual(normalized.issues, []);
    assert.ok(normalized.presentation);
    assert.equal(normalized.presentation.version, 1);
    assert.deepEqual(
      normalized.presentation.components.map((c) => c.kind),
      ["chart", "table", "choice"],
    );

    const emptyPres = buildQuoteComparisonPresentation([]);
    const emptyNorm = normalizePresentation(emptyPres);
    assert.deepEqual(emptyNorm.issues, []);
    assert.equal(emptyNorm.presentation.components[0].kind, "info");
  });

  it("normalizes consolidated procurement intake form with 0 issues", async () => {
    const { normalizePresentation } = await loadOfficialCruse();
    const intake = buildProcurementIntakeForm({
      gpuModel: "B200-HGX",
      gpuHours: 1000,
      startDate: "2027-02-01",
      maxBudgetCents: 350000,
      maxCarbonGPerKwh: 20,
    });

    const normalized = normalizePresentation(intake);
    assert.deepEqual(normalized.issues, []);
    assert.equal(normalized.presentation.components.length, 1);
    assert.equal(normalized.presentation.components[0].kind, "form");
    assert.equal(normalized.presentation.components[0].schema.properties.gpuModel.default, "B200-HGX");
    assert.equal(normalized.presentation.components[0].schema.properties.maxBudgetUsd.default, 3500);
  });

  it("normalizes receipt info & audit report presentations for verified and failed receipts with 0 issues", async () => {
    const { normalizePresentation } = await loadOfficialCruse();
    const identity = await generateSigningIdentity("verimesh-desk");
    const signed = await signEnvelope(makeSampleReceipt(), identity);
    const verified = await verifyEnvelope(signed);

    const okPres = buildReceiptInfoPresentation(signed, verified);
    const okNorm = normalizePresentation(okPres);
    assert.deepEqual(okNorm.issues, []);
    assert.deepEqual(okNorm.presentation.components.map((c) => c.kind), ["info", "report"]);
    assert.match(okNorm.presentation.components[0].fields.Verification, /VERIFIED/);

    const failPres = buildReceiptInfoPresentation(signed, { ok: false, reason: "Tampered payload" });
    const failNorm = normalizePresentation(failPres);
    assert.deepEqual(failNorm.issues, []);
    assert.match(failNorm.presentation.components[0].fields.Verification, /FAILED/);
  });
});

describe("Trust Inspector & Deployment Headers helpers", () => {
  it("inspects protocol badges accurately including sly_data wildcard detection", () => {
    const clean = inspectProtocolArtifacts({
      corsHeader: "*",
      manifest: { peer_policy: { mode: "closed" }, allowed_peers: ["https://nordgrid-compute.pages.dev"] },
      network: {
        cruse: { version: 1 },
        tools: [{ name: "front", allow: { from_downstream: { sly_data: ["nordgrid_reservation_token"] } } }],
      },
      agentCard: { verification: { keyFingerprint: "abcdef1234567890abcdef1234567890" } },
      nandaAgent: { verification: { keyFingerprint: "abcdef1234567890abcdef1234567890" } },
    });
    assert.equal(clean.every((b) => b.status === "pass"), true);

    const unsafe = inspectProtocolArtifacts({
      corsHeader: null,
      manifest: { peer_policy: { mode: "open" }, allowed_peers: [] },
      network: {
        tools: [{ name: "front", allow: { to_upstream: { sly_data: true } } }],
      },
      agentCard: { verification: { keyFingerprint: "1111111111111111" } },
      nandaAgent: { verification: { keyFingerprint: "2222222222222222" } },
    });
    const byId = Object.fromEntries(unsafe.map((b) => [b.id, b]));
    assert.equal(byId["peer-policy"].status, "fail");
    assert.equal(byId["sly-data"].status, "fail");
    assert.equal(byId["a2a-nanda"].status, "warn");
  });

  it("emits all required CORS and sandbox-worker CSP rules in deployment _headers", () => {
    const headers = deploymentHeaders("verimesh_desk");
    for (const route of [
      "/agent-manifest.json",
      "/verimesh_desk.network.json",
      "/links.json",
      "/agent-mcp.json",
      "/.well-known/nsdeploy.json",
      "/.well-known/nsdeploy-agent.json",
      "/.well-known/agent-card.json",
      "/.well-known/nanda-agent.json",
      "/runtime/sandbox-worker.js",
    ]) {
      assert.ok(headers.includes(route), `Missing ${route} in _headers`);
    }
    assert.ok(headers.includes("Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'"));
  });
});
