// HeliosGrid EcoAudit & Escrow deterministic compute pricing, offline ECDSA P-256
// cross-origin quote auditing, and verifiable arbitration escrow receipt issuance.

import {
  canonicalJson,
  getOrCreateSiteIdentity,
  sha256Hex,
  signEnvelope,
  verifyEnvelope,
} from "../kit/crypto-receipt.js";
import {
  DEFAULT_POLICY,
  evaluateQuotePolicy,
} from "../kit/policy-guard.js";

const IDENTITY_STORAGE_KEY = "helios-ecoaudit-signing-identity-v1";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_COMPLIANCE = ["EU-GDPR", "ISO-27001", "SOC2-Type2", "RE100-Verified", "Zero-Egress"];

export const HELIOS_META = Object.freeze({
  providerId: "helios_ecoaudit",
  providerName: "HeliosGrid EcoAudit & Escrow",
  defaultOrigin: "https://andrewyghub.github.io",
  greenCertFeeRate: 0.01,
  escrowBondRate: 0.02,
  quoteTtlHours: 24,
  contactEmail: "audit@heliosgrid.example",
  peers: {
    verimesh_desk: {
      name: "VeriMesh Procurement Desk",
      origin: "https://andrewyghub.github.io",
      url: "https://andrewyghub.github.io/verimesh-agentic-web/",
    },
    nordgrid_compute: {
      name: "NordGrid Compute Exchange",
      origin: "https://andrewyghub.github.io",
      url: "https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/",
    },
  },
});

export const HELIOS_PRIORITY_TIERS = Object.freeze({
  "spot-flex": { id: "spot-flex", label: "Spot Flex (0.88x)", multiplier: 0.88 },
  "reserved-sla": { id: "reserved-sla", label: "Reserved SLA (1.00x)", multiplier: 1.0 },
  "dedicated-burst": { id: "dedicated-burst", label: "Dedicated Burst (1.18x)", multiplier: 1.18 },
});

export const HELIOS_CLUSTERS = Object.freeze([
  Object.freeze({
    clusterId: "frankfurt-solar-h100",
    name: "Frankfurt Solar-H100",
    gpuModel: "H100-SXM",
    region: "DE-Frankfurt",
    energySource: "Utility Solar + Grid Battery Storage",
    carbonGPerKwh: 24,
    kwhPerGpuHour: 0.72,
    baseUnitRateCents: 275,
    availableGpuHours: 32000,
    slaUptimePct: 99.9,
    complianceTags: Object.freeze(["EU-GDPR", "ISO-27001", "RE100-Verified"]),
    notes: "Promotional EU fallback H100 capacity with low-latency DE-CIX peering.",
  }),
  Object.freeze({
    clusterId: "madrid-solar-l40s",
    name: "Madrid Solar-L40S",
    gpuModel: "L40S",
    region: "ES-Madrid",
    energySource: "Iberian Photovoltaic Solar Array",
    carbonGPerKwh: 28,
    kwhPerGpuHour: 0.38,
    baseUnitRateCents: 140,
    availableGpuHours: 48000,
    slaUptimePct: 99.85,
    complianceTags: Object.freeze(["EU-GDPR", "ISO-27001"]),
    notes: "High-density inference L40S fleet with predictable solar daylight pricing.",
  }),
  Object.freeze({
    clusterId: "dallas-nuc-a100",
    name: "Dallas Nuclear-A100",
    gpuModel: "A100-80GB",
    region: "US-Dallas",
    energySource: "Baseload Nuclear + Solar Firming",
    carbonGPerKwh: 34,
    kwhPerGpuHour: 0.48,
    baseUnitRateCents: 165,
    availableGpuHours: 55000,
    slaUptimePct: 99.92,
    complianceTags: Object.freeze(["ISO-27001", "SOC2-Type2"]),
    notes: "North American baseload backup A100-80GB capacity for burst overflow.",
  }),
]);

export const HELIOS_CLUSTER_IDS = Object.freeze(HELIOS_CLUSTERS.map((c) => c.clusterId));

// Reference carbon profiles for cross-provider escrow calculation when NordGrid is escrowed.
const KNOWN_EXTERNAL_CLUSTERS = Object.freeze({
  "oslo-hydro-h100": { carbonGPerKwh: 8, kwhPerGpuHour: 0.72 },
  "lulea-hydro-b200": { carbonGPerKwh: 11, kwhPerGpuHour: 1.05 },
  "reykjavik-geo-a100": { carbonGPerKwh: 16, kwhPerGpuHour: 0.45 },
});

// Bounded OAW action schema for signedQuote (strictly uses runtime/actions.js supported keywords).
const SIGNED_QUOTE_ACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "schemaVersion",
    "quoteId",
    "providerId",
    "providerName",
    "providerOrigin",
    "clusterId",
    "gpuModel",
    "gpuHours",
    "startDate",
    "priorityTier",
    "region",
    "energySource",
    "complianceTags",
    "carbonGPerKwh",
    "totalCarbonKg",
    "unitRateCents",
    "subtotalCents",
    "greenCertFeeCents",
    "totalCents",
    "slaUptimePct",
    "issuedAt",
    "expiresAt",
    "intentHashSha256",
    "signatureAlg",
    "signatureB64",
    "keyFingerprint",
    "publicKeyJwk",
  ],
  properties: {
    schemaVersion: { type: "string", enum: ["oaw-quote/1.0"] },
    quoteId: { type: "string", minLength: 3, maxLength: 32 },
    providerId: { type: "string", enum: ["nordgrid_compute", "helios_ecoaudit"] },
    providerName: { type: "string", minLength: 2, maxLength: 80 },
    providerOrigin: { type: "string", minLength: 7, maxLength: 200 },
    clusterId: { type: "string", minLength: 2, maxLength: 48 },
    gpuModel: { type: "string", enum: ["H100-SXM", "B200-HGX", "A100-80GB", "L40S"] },
    gpuHours: { type: "integer", minimum: 10, maximum: 100000 },
    startDate: { type: "string", format: "date" },
    priorityTier: { type: "string", enum: ["spot-flex", "reserved-sla", "dedicated-burst"] },
    region: { type: "string", minLength: 2, maxLength: 40 },
    energySource: { type: "string", minLength: 2, maxLength: 60 },
    complianceTags: {
      type: "array",
      items: { type: "string", enum: ALLOWED_COMPLIANCE },
    },
    carbonGPerKwh: { type: "number", minimum: 0, maximum: 500 },
    totalCarbonKg: { type: "number", minimum: 0 },
    unitRateCents: { type: "integer", minimum: 1 },
    subtotalCents: { type: "integer", minimum: 1 },
    greenCertFeeCents: { type: "integer", minimum: 0 },
    totalCents: { type: "integer", minimum: 1 },
    slaUptimePct: { type: "number", minimum: 95, maximum: 100 },
    issuedAt: { type: "string", minLength: 10, maxLength: 64 },
    expiresAt: { type: "string", minLength: 10, maxLength: 64 },
    intentHashSha256: { type: "string", minLength: 64, maxLength: 64 },
    signatureAlg: { type: "string", enum: ["ECDSA-P256-SHA256"] },
    signatureB64: { type: "string", minLength: 40, maxLength: 512 },
    keyFingerprint: { type: "string", minLength: 16, maxLength: 64 },
    publicKeyJwk: {
      type: "object",
      additionalProperties: false,
      required: ["kty", "crv", "x", "y"],
      properties: {
        kty: { type: "string", minLength: 1, maxLength: 16 },
        crv: { type: "string", minLength: 1, maxLength: 16 },
        x: { type: "string", minLength: 10, maxLength: 128 },
        y: { type: "string", minLength: 10, maxLength: 128 },
        ext: { type: "boolean" },
        key_ops: { type: "array", items: { type: "string", maxLength: 32 } },
        alg: { type: "string", maxLength: 32 },
        use: { type: "string", maxLength: 16 },
      },
    },
  },
};

export const HELIOS_READ_SCHEMAS = Object.freeze({
  get_auditor_state: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  issue_signed_quote: {
    type: "object",
    additionalProperties: false,
    required: ["clusterId", "gpuHours", "startDate", "priorityTier"],
    properties: {
      clusterId: {
        type: "string",
        enum: [...HELIOS_CLUSTER_IDS],
        description: "HeliosGrid backup cluster identifier.",
      },
      gpuHours: {
        type: "integer",
        minimum: 10,
        maximum: 100000,
        description: "Requested GPU-hours (10 to 100000).",
      },
      startDate: {
        type: "string",
        format: "date",
        description: "Compute start date in YYYY-MM-DD format.",
      },
      priorityTier: {
        type: "string",
        enum: ["spot-flex", "reserved-sla", "dedicated-burst"],
        description: "Priority tier.",
      },
    },
  },
  audit_signed_quote: {
    type: "object",
    additionalProperties: false,
    required: ["signedQuote"],
    properties: {
      signedQuote: SIGNED_QUOTE_ACTION_SCHEMA,
      maxBudgetCents: {
        type: "integer",
        minimum: 100,
        maximum: 100000000,
        description: "Optional buyer maximum budget in USD cents.",
      },
      maxCarbonGPerKwh: {
        type: "number",
        minimum: 0,
        maximum: 500,
        description: "Optional maximum grid carbon intensity in gCO2e/kWh.",
      },
      requiredCompliance: {
        type: "array",
        items: { type: "string", enum: ALLOWED_COMPLIANCE },
        description: "Optional mandatory compliance tags.",
      },
      preferredRegions: {
        type: "array",
        items: { type: "string", minLength: 2, maxLength: 40 },
        description: "Optional preferred regions.",
      },
      requireAuditPass: {
        type: "boolean",
        description: "Whether cryptographic audit must pass.",
      },
    },
  },
});

function randomCode(prefix, length = 8) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = `${prefix}-`;
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function resolveOrigin(overrideOrigin) {
  if (overrideOrigin) return overrideOrigin;
  if (typeof location !== "undefined" && location.origin && location.origin !== "null") {
    return location.origin;
  }
  return HELIOS_META.defaultOrigin;
}

export function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function defaultStartDate(offsetDays = 3) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

export function formatUsd(cents) {
  return `$${(Number(cents || 0) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function findHeliosCluster(clusterId) {
  return HELIOS_CLUSTERS.find((c) => c.clusterId === clusterId) || null;
}

export function isValidIsoDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export async function getHeliosIdentity() {
  return getOrCreateSiteIdentity(IDENTITY_STORAGE_KEY);
}

export function calculateHeliosQuote({ clusterId, gpuHours, startDate, priorityTier }) {
  const cluster = findHeliosCluster(clusterId);
  if (!cluster) {
    return { ok: false, reason: `Unknown HeliosGrid clusterId "${clusterId}".` };
  }
  if (!Number.isInteger(gpuHours) || gpuHours < 10 || gpuHours > 100000) {
    return { ok: false, reason: "gpuHours must be an integer between 10 and 100000." };
  }
  if (!isValidIsoDate(startDate)) {
    return { ok: false, reason: "startDate must be a valid YYYY-MM-DD date." };
  }
  const tier = HELIOS_PRIORITY_TIERS[priorityTier];
  if (!tier) {
    return { ok: false, reason: `Unsupported priorityTier "${priorityTier}".` };
  }
  const unitRateCents = Math.max(1, Math.round(cluster.baseUnitRateCents * tier.multiplier));
  const subtotalCents = unitRateCents * gpuHours;
  const greenCertFeeCents = Math.round(subtotalCents * HELIOS_META.greenCertFeeRate);
  const totalCents = subtotalCents + greenCertFeeCents;
  const totalCarbonKg = Number(((gpuHours * cluster.kwhPerGpuHour * cluster.carbonGPerKwh) / 1000).toFixed(3));
  return {
    ok: true,
    cluster,
    tier,
    unitRateCents,
    subtotalCents,
    greenCertFeeCents,
    totalCents,
    totalCarbonKg,
  };
}

export async function issueSignedQuote(args, options = {}) {
  const calc = calculateHeliosQuote(args);
  if (!calc.ok) return calc;
  const now = new Date();
  const expires = new Date(now.getTime() + HELIOS_META.quoteTtlHours * 3600 * 1000);
  const payload = {
    schemaVersion: "oaw-quote/1.0",
    quoteId: options.quoteId || randomCode("HLQ", 8),
    providerId: HELIOS_META.providerId,
    providerName: HELIOS_META.providerName,
    providerOrigin: resolveOrigin(options.providerOrigin),
    clusterId: calc.cluster.clusterId,
    gpuModel: calc.cluster.gpuModel,
    gpuHours: args.gpuHours,
    startDate: args.startDate,
    priorityTier: args.priorityTier,
    region: calc.cluster.region,
    energySource: calc.cluster.energySource,
    complianceTags: [...calc.cluster.complianceTags],
    carbonGPerKwh: calc.cluster.carbonGPerKwh,
    totalCarbonKg: calc.totalCarbonKg,
    unitRateCents: calc.unitRateCents,
    subtotalCents: calc.subtotalCents,
    greenCertFeeCents: calc.greenCertFeeCents,
    totalCents: calc.totalCents,
    slaUptimePct: calc.cluster.slaUptimePct,
    issuedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  };
  const identity = options.identity || await getHeliosIdentity();
  const signedQuote = await signEnvelope(payload, identity);
  return { ok: true, signedQuote };
}

export async function auditSignedQuote(args) {
  const quote = args?.signedQuote;
  if (!quote || typeof quote !== "object") {
    return { ok: false, reason: "signedQuote object is required." };
  }

  let verifyResult = null;
  let signatureValid = false;
  try {
    verifyResult = await verifyEnvelope(quote);
    signatureValid = Boolean(verifyResult && (verifyResult.valid === true || verifyResult.ok === true));
  } catch (err) {
    verifyResult = { valid: false, reason: String(err?.message || err) };
    signatureValid = false;
  }

  const nowMs = Date.now();
  const expiresMs = Date.parse(quote.expiresAt);
  const notExpired = Number.isFinite(expiresMs) && expiresMs > nowMs;

  const arithmeticValid =
    Number.isInteger(quote.unitRateCents)
    && Number.isInteger(quote.gpuHours)
    && Number.isInteger(quote.subtotalCents)
    && Number.isInteger(quote.greenCertFeeCents)
    && Number.isInteger(quote.totalCents)
    && quote.unitRateCents * quote.gpuHours === quote.subtotalCents
    && quote.subtotalCents + quote.greenCertFeeCents === quote.totalCents;

  const policy = {
    maxBudgetCents: args.maxBudgetCents ?? DEFAULT_POLICY.maxBudgetCents,
    maxCarbonGPerKwh: args.maxCarbonGPerKwh ?? DEFAULT_POLICY.maxCarbonGPerKwh,
    requiredCompliance: Array.isArray(args.requiredCompliance)
      ? [...args.requiredCompliance]
      : [...(DEFAULT_POLICY.requiredCompliance || [])],
    ...(Array.isArray(args.preferredRegions) ? { preferredRegions: [...args.preferredRegions] } : {}),
    requireAuditPass: args.requireAuditPass ?? DEFAULT_POLICY.requireAuditPass ?? true,
  };

  const cryptoOk = signatureValid && notExpired && arithmeticValid;
  let policyEval = null;
  let policyPassed = true;
  const policyReasons = [];
  try {
    policyEval = evaluateQuotePolicy(quote, policy, { auditPassed: cryptoOk });
    if (policyEval && typeof policyEval === "object") {
      if (typeof policyEval.passed === "boolean") policyPassed = policyEval.passed;
      else if (typeof policyEval.pass === "boolean") policyPassed = policyEval.pass;
      else if (typeof policyEval.compliant === "boolean") policyPassed = policyEval.compliant;
      else if (typeof policyEval.ok === "boolean") policyPassed = policyEval.ok;
      const list = policyEval.violations || policyEval.reasons || policyEval.failures || [];
      if (Array.isArray(list)) {
        for (const item of list) {
          policyReasons.push(typeof item === "string" ? item : (item.reason || item.message || JSON.stringify(item)));
        }
      }
    }
  } catch (err) {
    policyPassed = false;
    policyReasons.push(String(err?.message || err));
  }

  // Deterministic safety net on core policy caps in addition to policy-guard output.
  if (quote.totalCents > policy.maxBudgetCents) {
    policyPassed = false;
    if (!policyReasons.some((r) => /budget/i.test(r))) {
      policyReasons.push(`Total ${quote.totalCents} cents exceeds maxBudgetCents ${policy.maxBudgetCents}.`);
    }
  }
  if (quote.carbonGPerKwh > policy.maxCarbonGPerKwh) {
    policyPassed = false;
    if (!policyReasons.some((r) => /carbon/i.test(r))) {
      policyReasons.push(`Carbon intensity ${quote.carbonGPerKwh} gCO2e/kWh exceeds maxCarbonGPerKwh ${policy.maxCarbonGPerKwh}.`);
    }
  }
  for (const reqTag of policy.requiredCompliance) {
    if (!Array.isArray(quote.complianceTags) || !quote.complianceTags.includes(reqTag)) {
      policyPassed = false;
      if (!policyReasons.some((r) => r.includes(reqTag))) {
        policyReasons.push(`Missing required compliance tag "${reqTag}".`);
      }
    }
  }

  const reasons = [];
  if (!signatureValid) {
    reasons.push(`ECDSA P-256 signature verification failed: ${verifyResult?.reason || "payload tampered or key mismatch"}.`);
  }
  if (!notExpired) {
    reasons.push(`Quote expired at ${quote.expiresAt}.`);
  }
  if (!arithmeticValid) {
    reasons.push("Quote arithmetic check failed (subtotalCents or totalCents inconsistent).");
  }
  reasons.push(...policyReasons);

  const auditPassed = signatureValid && notExpired && arithmeticValid && policyPassed;
  const auditDigest = await sha256Hex(canonicalJson({
    quoteId: quote.quoteId,
    providerId: quote.providerId,
    keyFingerprint: quote.keyFingerprint,
    intentHashSha256: quote.intentHashSha256,
    signatureValid,
    notExpired,
    arithmeticValid,
    policyPassed,
  }));

  return {
    ok: true,
    auditPassed,
    verdict: auditPassed ? "PASS" : "REJECT",
    quoteId: quote.quoteId,
    providerId: quote.providerId,
    clusterId: quote.clusterId,
    signatureValid,
    notExpired,
    arithmeticValid,
    policyPassed,
    keyFingerprint: quote.keyFingerprint,
    intentHashSha256: quote.intentHashSha256,
    auditDigest,
    reasons,
    policyEvaluated: policy,
    policyEvaluation: policyEval,
    auditedAt: new Date().toISOString(),
  };
}

export async function openArbitrationEscrow(args, options = {}) {
  const quoteId = String(args?.quoteId || "").trim();
  const providerId = String(args?.providerId || "").trim();
  const clusterId = String(args?.clusterId || "").trim();
  const gpuHours = Number(args?.gpuHours);
  const expectedTotalCents = Number(args?.expectedTotalCents);
  const carbonCapGPerKwh = Number(args?.carbonCapGPerKwh);
  const disputeWindowHours = Number(args?.disputeWindowHours);
  const buyerOrg = String(args?.buyerOrg || "").trim();
  const buyerEmail = String(args?.buyerEmail || "").trim();

  if (quoteId.length < 3 || quoteId.length > 32) {
    return { ok: false, reason: "quoteId must be 3 to 32 characters." };
  }
  if (!["nordgrid_compute", "helios_ecoaudit", "verimesh_desk"].includes(providerId)) {
    return { ok: false, reason: `Unsupported providerId "${providerId}".` };
  }
  if (clusterId.length < 2 || clusterId.length > 48) {
    return { ok: false, reason: "clusterId must be 2 to 48 characters." };
  }
  if (!Number.isInteger(gpuHours) || gpuHours < 10 || gpuHours > 100000) {
    return { ok: false, reason: "gpuHours must be an integer between 10 and 100000." };
  }
  if (!Number.isInteger(expectedTotalCents) || expectedTotalCents < 100 || expectedTotalCents > 100000000) {
    return { ok: false, reason: "expectedTotalCents must be an integer between 100 and 100000000." };
  }
  if (!Number.isFinite(carbonCapGPerKwh) || carbonCapGPerKwh < 0 || carbonCapGPerKwh > 500) {
    return { ok: false, reason: "carbonCapGPerKwh must be between 0 and 500." };
  }
  if (!Number.isInteger(disputeWindowHours) || disputeWindowHours < 1 || disputeWindowHours > 720) {
    return { ok: false, reason: "disputeWindowHours must be an integer between 1 and 720." };
  }
  if (!buyerOrg || buyerOrg.length > 80) {
    return { ok: false, reason: "buyerOrg is required (1 to 80 characters)." };
  }
  if (!EMAIL_RE.test(buyerEmail) || buyerEmail.length > 120) {
    return { ok: false, reason: "A valid buyerEmail address is required." };
  }

  const localCluster = findHeliosCluster(clusterId);
  const extCluster = KNOWN_EXTERNAL_CLUSTERS[clusterId];
  const carbonGPerKwh = localCluster
    ? localCluster.carbonGPerKwh
    : (extCluster ? extCluster.carbonGPerKwh : Math.min(carbonCapGPerKwh, 25));
  const kwhPerGpuHour = localCluster
    ? localCluster.kwhPerGpuHour
    : (extCluster ? extCluster.kwhPerGpuHour : 0.7);
  const totalCarbonKg = Number(((gpuHours * kwhPerGpuHour * carbonGPerKwh) / 1000).toFixed(3));
  const cancellationFeeCents = Math.round(expectedTotalCents * HELIOS_META.escrowBondRate);

  const policySnapshot = {
    maxBudgetCents: Math.max(100, expectedTotalCents),
    maxCarbonGPerKwh: carbonCapGPerKwh,
    requiredCompliance: Array.isArray(args.requiredCompliance) && args.requiredCompliance.length
      ? args.requiredCompliance.filter((t) => ALLOWED_COMPLIANCE.includes(t))
      : ["EU-GDPR", "ISO-27001"],
    requireAuditPass: true,
  };

  const receiptId = options.receiptId || randomCode("HLE", 8);
  const auditDigest = await sha256Hex(canonicalJson({
    receiptId,
    quoteId,
    providerId,
    clusterId,
    gpuHours,
    expectedTotalCents,
    carbonCapGPerKwh,
    disputeWindowHours,
  }));

  const payload = {
    schemaVersion: "oaw-receipt/1.0",
    receiptId,
    actionType: "arbitration_escrow",
    status: "escrowed",
    quoteId,
    providerId,
    clusterId,
    gpuHours,
    buyerOrg,
    buyerEmail,
    totalCents: expectedTotalCents,
    cancellationFeeCents,
    carbonGPerKwh,
    totalCarbonKg,
    policySnapshot,
    disputeWindowHours,
    auditDigest,
    issuedAt: new Date().toISOString(),
  };

  const identity = options.identity || await getHeliosIdentity();
  const receipt = await signEnvelope(payload, identity);
  const escrowToken = `HLET-${randomCode("SEC", 8).slice(4)}-${receipt.intentHashSha256.slice(0, 12).toUpperCase()}`;

  return {
    ok: true,
    receipt,
    escrowToken,
    escrowSummary: {
      escrowRef: receipt.receiptId,
      quoteId: receipt.quoteId,
      providerId: receipt.providerId,
      clusterId: receipt.clusterId,
      gpuHours: receipt.gpuHours,
      totalCents: receipt.totalCents,
      cancellationFeeCents: receipt.cancellationFeeCents,
      carbonGPerKwh: receipt.carbonGPerKwh,
      totalCarbonKg: receipt.totalCarbonKg,
      disputeWindowHours: receipt.disputeWindowHours,
      auditDigest: receipt.auditDigest,
      status: receipt.status,
      keyFingerprint: receipt.keyFingerprint,
      issuedAt: receipt.issuedAt,
    },
  };
}
