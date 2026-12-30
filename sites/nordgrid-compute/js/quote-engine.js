// Shared deterministic pricing, ECDSA P-256 quote issuance, and capacity reservation lock engine.
// Used identically by manual UI (app.js), page-local site-actions.js, and cross-origin bridge-actions.js.

import {
  getOrCreateSiteIdentity,
  signEnvelope,
  verifyEnvelope,
} from "../kit/crypto-receipt.js";
import { checkPriceDrift } from "../kit/policy-guard.js";
import {
  CLUSTER_IDS,
  NORDGRID_CLUSTERS,
  PRIORITY_TIERS,
  PROVIDER_META,
  findClusterById,
  todayIsoDate,
} from "./catalog.js";

const IDENTITY_STORAGE_KEY = "nordgrid-compute-signing-identity-v1";
const QUOTE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const NORDGRID_READ_SCHEMAS = Object.freeze({
  get_provider_state: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  search_clusters: {
    type: "object",
    additionalProperties: false,
    required: ["minGpuHours"],
    properties: {
      gpuModel: {
        type: "string",
        enum: ["H100-SXM", "B200-HGX", "A100-80GB", "L40S"],
        description: "Optional GPU model filter.",
      },
      minGpuHours: {
        type: "integer",
        minimum: 10,
        maximum: 100000,
        description: "Minimum available GPU-hours required.",
      },
      maxCarbonGPerKwh: {
        type: "number",
        minimum: 0,
        maximum: 500,
        description: "Optional maximum grid carbon intensity in gCO2e/kWh.",
      },
      region: {
        type: "string",
        minLength: 2,
        maxLength: 40,
        description: "Optional region filter such as NO-Oslo, SE-Lulea, or IS-Reykjavik.",
      },
    },
  },
  issue_signed_quote: {
    type: "object",
    additionalProperties: false,
    required: ["clusterId", "gpuHours", "startDate", "priorityTier"],
    properties: {
      clusterId: {
        type: "string",
        enum: [...CLUSTER_IDS],
        description: "NordGrid cluster identifier.",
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
        description: "Scheduling priority tier.",
      },
    },
  },
});

function randomCode(prefix, length = 8) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = `${prefix}-`;
  for (let i = 0; i < length; i += 1) {
    out += QUOTE_ALPHABET[bytes[i] % QUOTE_ALPHABET.length];
  }
  return out;
}

function resolveOrigin(overrideOrigin) {
  if (overrideOrigin) {
    return overrideOrigin;
  }
  if (typeof location !== "undefined" && location.origin && location.origin !== "null") {
    return location.origin;
  }
  return PROVIDER_META.defaultOrigin;
}

export function isValidIsoDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) {
    return false;
  }
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function searchNordGridClusters(args, reservedByCluster = {}) {
  const minGpuHours = Number(args?.minGpuHours);
  if (!Number.isInteger(minGpuHours) || minGpuHours < 10 || minGpuHours > 100000) {
    return { ok: false, reason: "minGpuHours must be an integer between 10 and 100000." };
  }
  const gpuModel = args?.gpuModel ? String(args.gpuModel).trim() : null;
  const maxCarbon = args?.maxCarbonGPerKwh !== undefined && args?.maxCarbonGPerKwh !== null
    ? Number(args.maxCarbonGPerKwh)
    : null;
  const region = args?.region ? String(args.region).trim().toLowerCase() : null;

  const matches = [];
  for (const cluster of NORDGRID_CLUSTERS) {
    const used = Number(reservedByCluster[cluster.clusterId] || 0);
    const remaining = Math.max(0, cluster.availableGpuHours - used);
    if (remaining < minGpuHours) continue;
    if (gpuModel && cluster.gpuModel !== gpuModel) continue;
    if (maxCarbon !== null && Number.isFinite(maxCarbon) && cluster.carbonGPerKwh > maxCarbon) continue;
    if (region && !cluster.region.toLowerCase().includes(region)) continue;
    matches.push({
      clusterId: cluster.clusterId,
      name: cluster.name,
      gpuModel: cluster.gpuModel,
      region: cluster.region,
      energySource: cluster.energySource,
      carbonGPerKwh: cluster.carbonGPerKwh,
      baseUnitRateCents: cluster.baseUnitRateCents,
      remainingGpuHours: remaining,
      slaUptimePct: cluster.slaUptimePct,
      complianceTags: [...cluster.complianceTags],
    });
  }

  return {
    ok: true,
    today: todayIsoDate(),
    count: matches.length,
    clusters: matches,
  };
}

export function calculateNordGridQuote({ clusterId, gpuHours, startDate, priorityTier }, reservedByCluster = {}) {
  const cluster = findClusterById(clusterId);
  if (!cluster) {
    return { ok: false, reason: `Unknown clusterId "${clusterId}". Choose one of: ${CLUSTER_IDS.join(", ")}.` };
  }
  if (!Number.isInteger(gpuHours) || gpuHours < 10 || gpuHours > 100000) {
    return { ok: false, reason: "gpuHours must be an integer between 10 and 100000." };
  }
  if (!isValidIsoDate(startDate)) {
    return { ok: false, reason: "startDate must be a valid calendar date in YYYY-MM-DD format." };
  }
  const tier = PRIORITY_TIERS[priorityTier];
  if (!tier) {
    return { ok: false, reason: `Unsupported priorityTier "${priorityTier}".` };
  }
  const used = Number(reservedByCluster[cluster.clusterId] || 0);
  const remaining = Math.max(0, cluster.availableGpuHours - used);
  if (gpuHours > remaining) {
    return {
      ok: false,
      reason: `Insufficient capacity on ${cluster.name}: requested ${gpuHours} GPU-hours but only ${remaining} GPU-hours remain.`,
    };
  }

  const unitRateCents = Math.max(1, Math.round(cluster.baseUnitRateCents * tier.multiplier));
  const subtotalCents = unitRateCents * gpuHours;
  const greenCertFeeCents = Math.round(subtotalCents * PROVIDER_META.greenCertFeeRate);
  const totalCents = subtotalCents + greenCertFeeCents;
  const cancellationFeeCents = Math.round(totalCents * tier.cancellationFeeRate);
  const totalCarbonKg = Number(((gpuHours * cluster.kwhPerGpuHour * cluster.carbonGPerKwh) / 1000).toFixed(3));

  return {
    ok: true,
    cluster,
    tier,
    unitRateCents,
    subtotalCents,
    greenCertFeeCents,
    totalCents,
    cancellationFeeCents,
    totalCarbonKg,
    remainingGpuHours: remaining,
  };
}

export async function getNordGridIdentity() {
  return getOrCreateSiteIdentity(IDENTITY_STORAGE_KEY);
}

export async function issueSignedQuote(args, options = {}) {
  const calc = calculateNordGridQuote(args, options.reservedByCluster || {});
  if (!calc.ok) {
    return calc;
  }
  const now = new Date();
  const expires = new Date(now.getTime() + PROVIDER_META.quoteTtlHours * 3600 * 1000);
  const quoteId = options.quoteId || randomCode("NGQ", 8);

  const payload = {
    schemaVersion: "oaw-quote/1.0",
    quoteId,
    providerId: PROVIDER_META.providerId,
    providerName: PROVIDER_META.providerName,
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

  const identity = options.identity || await getNordGridIdentity();
  const signedQuote = await signEnvelope(payload, identity);
  return {
    ok: true,
    signedQuote,
  };
}

export function detectDrift(expectedCents, actualCents) {
  let guardResult = null;
  try {
    guardResult = checkPriceDrift(expectedCents, actualCents);
  } catch {
    guardResult = null;
  }
  const numericDrift = Number(expectedCents) !== Number(actualCents);
  const guardDrifted = Boolean(
    guardResult && (guardResult.drifted === true || guardResult.ok === false || guardResult.withinTolerance === false)
  );
  return {
    drifted: numericDrift || guardDrifted,
    expectedCents: Number(expectedCents),
    actualCents: Number(actualCents),
    deltaCents: Number(actualCents) - Number(expectedCents),
    guardResult,
  };
}

export async function lockCapacityReservation(args, options = {}) {
  const quoteId = String(args?.quoteId || "").trim();
  if (quoteId.length < 3 || quoteId.length > 32) {
    return { ok: false, reason: "quoteId must be between 3 and 32 characters." };
  }
  const buyerOrg = String(args?.buyerOrg || "").trim();
  const buyerEmail = String(args?.buyerEmail || "").trim();
  if (!buyerOrg || buyerOrg.length > 80) {
    return { ok: false, reason: "buyerOrg is required (1 to 80 characters)." };
  }
  if (!EMAIL_RE.test(buyerEmail) || buyerEmail.length > 120) {
    return { ok: false, reason: "A valid buyerEmail address is required." };
  }

  const calc = calculateNordGridQuote(
    {
      clusterId: args.clusterId,
      gpuHours: args.gpuHours,
      startDate: args.startDate,
      priorityTier: args.priorityTier,
    },
    options.reservedByCluster || {},
  );
  if (!calc.ok) {
    return calc;
  }

  const drift = detectDrift(args.expectedTotalCents, calc.totalCents);
  if (drift.drifted) {
    return {
      ok: false,
      reason: `Price drift detected: expected ${drift.expectedCents} cents, but deterministic recalculation is ${drift.actualCents} cents (delta ${drift.deltaCents} cents). Issue a fresh signed quote before locking capacity.`,
      expectedTotalCents: drift.expectedCents,
      actualTotalCents: drift.actualCents,
    };
  }

  const receiptId = options.receiptId || randomCode("NGR", 8);
  const payload = {
    schemaVersion: "oaw-receipt/1.0",
    receiptId,
    actionType: "capacity_lock",
    status: "reserved",
    quoteId,
    providerId: PROVIDER_META.providerId,
    clusterId: calc.cluster.clusterId,
    gpuHours: args.gpuHours,
    buyerOrg,
    buyerEmail,
    totalCents: calc.totalCents,
    cancellationFeeCents: calc.cancellationFeeCents,
    carbonGPerKwh: calc.cluster.carbonGPerKwh,
    totalCarbonKg: calc.totalCarbonKg,
    issuedAt: new Date().toISOString(),
  };

  const identity = options.identity || await getNordGridIdentity();
  const receipt = await signEnvelope(payload, identity);
  const reservationToken = `NGRT-${receipt.receiptId.slice(4)}-${receipt.intentHashSha256.slice(0, 12).toUpperCase()}`;

  return {
    ok: true,
    receipt,
    reservationToken,
    reservationSummary: {
      receiptId: receipt.receiptId,
      quoteId: receipt.quoteId,
      providerId: receipt.providerId,
      clusterId: receipt.clusterId,
      gpuHours: receipt.gpuHours,
      startDate: args.startDate,
      priorityTier: args.priorityTier,
      totalCents: receipt.totalCents,
      cancellationFeeCents: receipt.cancellationFeeCents,
      carbonGPerKwh: receipt.carbonGPerKwh,
      totalCarbonKg: receipt.totalCarbonKg,
      status: receipt.status,
      keyFingerprint: receipt.keyFingerprint,
      issuedAt: receipt.issuedAt,
    },
  };
}

export async function verifyNordGridEnvelope(envelope) {
  const res = await verifyEnvelope(envelope);
  const valid = Boolean(res && (res.valid === true || res.ok === true));
  return { valid, details: res };
}
