/**
 * Shared domain data, constants, formatters, and canonical action inputSchemas
 * for VeriMesh Procurement Desk (used identically by manual UI, site-actions.js,
 * and bridge/bridge-actions.js).
 */
import { DEFAULT_POLICY } from "../kit/policy-guard.js";

export class DeskData {
  static SITE_ORIGIN = "https://andrewyghub.github.io";
  static PUBLISHED_KEY_FINGERPRINT = "e7f4a21c8b09d35f4c12a9e03d71b684";

  static GPU_MODELS = Object.freeze(["H100-SXM", "B200-HGX", "A100-80GB", "L40S"]);
  static PRIORITY_TIERS = Object.freeze(["spot-flex", "reserved-sla", "dedicated-burst"]);
  static COMPLIANCE_TAGS = Object.freeze([
    "EU-GDPR",
    "ISO-27001",
    "SOC2-Type2",
    "RE100-Verified",
    "Zero-Egress",
  ]);
  static QUOTE_PROVIDERS = Object.freeze(["nordgrid_compute", "helios_ecoaudit"]);
  static SETTLEMENT_PROVIDERS = Object.freeze(["nordgrid_compute", "helios_ecoaudit", "verimesh_desk"]);

  static PARTNERS = Object.freeze({
    nordgrid_compute: Object.freeze({
      id: "nordgrid_compute",
      name: "NordGrid Green Compute Exchange",
      origin: "https://andrewyghub.github.io",
      networkUrl: "https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/nordgrid_compute",
      url: "https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/",
      carbonBand: "8-18 gCO2e/kWh",
      role: "Primary Nordic hydro & geothermal low-carbon compute exchange",
    }),
    helios_ecoaudit: Object.freeze({
      id: "helios_ecoaudit",
      name: "HeliosGrid Reserve & EcoAudit",
      origin: "https://andrewyghub.github.io",
      networkUrl: "https://andrewyghub.github.io/verimesh-agentic-web/helios/helios_ecoaudit",
      url: "https://andrewyghub.github.io/verimesh-agentic-web/helios/",
      carbonBand: "22-35 gCO2e/kWh",
      role: "Reserve compute capacity, independent signature/carbon auditor & arbitration escrow",
    }),
  });

  static CANCELLATION_POLICY = Object.freeze({
    freeWindowHours: 24,
    afterWindowRate: 0.10,
    ruleSummary: "0% free cancellation within 24 hours of issuance; 10% fee (rounded to nearest cent) after 24 hours.",
  });

  static DEFAULT_POLICY = DEFAULT_POLICY;

  static SAMPLE_QUERIES = Object.freeze([
    "Compare signed H100-SXM quotes for 400 GPU-hours starting next Monday under $2,500 and 30 gCO2e/kWh with EU-GDPR and ISO-27001 compliance.",
    "What are VeriMesh's cancellation fee windows, carbon cap governance rules, and arbitration escrow policies?",
    "Prefill the settlement form with the best verified low-carbon cluster quote for 400 GPU-hours.",
    "Look up settlement receipt VMR-SEED01 for ops@alpine-climate.org and tell me what revoking it today would cost.",
    "Can you pay by wire transfer or modify an existing settlement directly without revoking?",
  ]);

  static REFERENCE_QUOTE_SPECS = Object.freeze([
    Object.freeze({
      schemaVersion: "oaw-quote/1.0",
      quoteId: "NGQ-REF401",
      providerId: "nordgrid_compute",
      providerName: "NordGrid Green Compute Exchange",
      providerOrigin: "https://andrewyghub.github.io",
      clusterId: "ng-fjord-h100-01",
      gpuModel: "H100-SXM",
      gpuHours: 400,
      priorityTier: "reserved-sla",
      region: "NO-West",
      energySource: "Nordic Hydroelectric (100% RE100)",
      complianceTags: ["EU-GDPR", "ISO-27001", "SOC2-Type2", "RE100-Verified", "Zero-Egress"],
      carbonGPerKwh: 11.4,
      totalCarbonKg: 3.19,
      unitRateCents: 285,
      subtotalCents: 114000,
      greenCertFeeCents: 4000,
      totalCents: 118000,
      slaUptimePct: 99.95,
    }),
    Object.freeze({
      schemaVersion: "oaw-quote/1.0",
      quoteId: "HLQ-REF402",
      providerId: "helios_ecoaudit",
      providerName: "HeliosGrid Reserve & EcoAudit",
      providerOrigin: "https://andrewyghub.github.io",
      clusterId: "hl-provence-h100-02",
      gpuModel: "H100-SXM",
      gpuHours: 400,
      priorityTier: "reserved-sla",
      region: "FR-South",
      energySource: "Solar + Nuclear Baseload Reserve",
      complianceTags: ["EU-GDPR", "ISO-27001", "SOC2-Type2", "RE100-Verified"],
      carbonGPerKwh: 26.8,
      totalCarbonKg: 7.5,
      unitRateCents: 265,
      subtotalCents: 106000,
      greenCertFeeCents: 3500,
      totalCents: 109500,
      slaUptimePct: 99.9,
    }),
  ]);

  static SEED_SETTLEMENT_SPEC = Object.freeze({
    schemaVersion: "oaw-receipt/1.0",
    receiptId: "VMR-SEED01",
    actionType: "settlement_commit",
    status: "committed",
    quoteId: "NGQ-SEED99",
    providerId: "nordgrid_compute",
    clusterId: "ng-fjord-h100-01",
    gpuHours: 240,
    buyerOrg: "Alpine Climate Research",
    buyerEmail: "ops@alpine-climate.org",
    totalCents: 72000,
    cancellationFeeCents: 0,
    carbonGPerKwh: 11.4,
    totalCarbonKg: 1.92,
    policySnapshot: {
      maxBudgetCents: 250000,
      maxCarbonGPerKwh: 30,
      requiredCompliance: ["EU-GDPR", "ISO-27001"],
      preferredRegions: ["NO-West", "IS-Reykjavik", "SE-North"],
      requireAuditPass: true,
    },
    auditDigest: "sha256:4a9c8e1d7f20b3a65c81e04d92b7f3016e5a8c4d19f2b70e3c6a9d814b2f5e0c",
    issuedAt: "2026-12-28T08:00:00.000Z",
  });

  static formatUsd(cents) {
    const value = Number(cents);
    if (!Number.isFinite(value)) return "$0.00";
    return `$${(value / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  static todayIsoDate(now = new Date()) {
    return now.toISOString().slice(0, 10);
  }

  static addDaysIsoDate(days, now = new Date()) {
    return new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);
  }

  static estimateTotalCarbonKg(gpuHours, carbonGPerKwh) {
    const hours = Number(gpuHours);
    const intensity = Number(carbonGPerKwh);
    if (!Number.isFinite(hours) || !Number.isFinite(intensity) || hours < 0 || intensity < 0) {
      return 0;
    }
    // 0.7 kW nominal power draw per GPU-hour => kWh = hours * 0.7; kgCO2e = (kWh * gCO2e/kWh) / 1000
    return Math.round(((hours * 0.7 * intensity) / 1000) * 100) / 100;
  }

  static plainText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  /**
   * Action inputSchema helpers strictly complying with runtime/actions.js checkSchema():
   * - Supported keywords only (no pattern, no const, no uri/date-time formats)
   * - Every object schema declares explicit properties + additionalProperties: false
   */
  static publicKeyJwkSchema() {
    return {
      type: "object",
      additionalProperties: false,
      required: ["kty", "crv", "x", "y"],
      properties: {
        kty: { type: "string", minLength: 1, maxLength: 16 },
        crv: { type: "string", minLength: 1, maxLength: 16 },
        x: { type: "string", minLength: 10, maxLength: 128 },
        y: { type: "string", minLength: 10, maxLength: 128 },
        ext: { type: "boolean" },
        key_ops: {
          type: "array",
          maxItems: 8,
          items: { type: "string", minLength: 1, maxLength: 24 },
        },
        alg: { type: "string", minLength: 1, maxLength: 32 },
        use: { type: "string", minLength: 1, maxLength: 16 },
        kid: { type: "string", minLength: 1, maxLength: 128 },
      },
    };
  }

  static quoteInputSchema(requireSignature = false) {
    const required = requireSignature
      ? [
          "schemaVersion",
          "quoteId",
          "providerId",
          "clusterId",
          "gpuHours",
          "totalCents",
          "carbonGPerKwh",
          "intentHashSha256",
          "signatureAlg",
          "signatureB64",
          "keyFingerprint",
          "publicKeyJwk",
        ]
      : ["quoteId", "totalCents", "carbonGPerKwh"];

    return {
      type: "object",
      additionalProperties: false,
      required,
      properties: {
        schemaVersion: { type: "string", enum: ["oaw-quote/1.0"] },
        quoteId: { type: "string", minLength: 3, maxLength: 32 },
        providerId: { type: "string", enum: [...DeskData.QUOTE_PROVIDERS] },
        providerName: { type: "string", minLength: 2, maxLength: 80 },
        providerOrigin: { type: "string", minLength: 4, maxLength: 160 },
        clusterId: { type: "string", minLength: 2, maxLength: 48 },
        gpuModel: { type: "string", enum: [...DeskData.GPU_MODELS] },
        gpuHours: { type: "integer", minimum: 10, maximum: 100000 },
        startDate: { type: "string", format: "date" },
        priorityTier: { type: "string", enum: [...DeskData.PRIORITY_TIERS] },
        region: { type: "string", minLength: 2, maxLength: 40 },
        energySource: { type: "string", minLength: 2, maxLength: 60 },
        complianceTags: {
          type: "array",
          maxItems: 10,
          items: { type: "string", enum: [...DeskData.COMPLIANCE_TAGS] },
        },
        carbonGPerKwh: { type: "number", minimum: 0, maximum: 500 },
        totalCarbonKg: { type: "number", minimum: 0, maximum: 1000000 },
        unitRateCents: { type: "integer", minimum: 1, maximum: 100000000 },
        subtotalCents: { type: "integer", minimum: 1, maximum: 100000000 },
        greenCertFeeCents: { type: "integer", minimum: 0, maximum: 100000000 },
        totalCents: { type: "integer", minimum: 1, maximum: 100000000 },
        slaUptimePct: { type: "number", minimum: 95, maximum: 100 },
        issuedAt: { type: "string", minLength: 10, maxLength: 40 },
        expiresAt: { type: "string", minLength: 10, maxLength: 40 },
        intentHashSha256: { type: "string", minLength: 64, maxLength: 64 },
        signatureAlg: { type: "string", enum: ["ECDSA-P256-SHA256"] },
        signatureB64: { type: "string", minLength: 40, maxLength: 512 },
        keyFingerprint: { type: "string", minLength: 16, maxLength: 64 },
        publicKeyJwk: DeskData.publicKeyJwkSchema(),
      },
    };
  }

  static policySnapshotSchema() {
    return {
      type: "object",
      additionalProperties: false,
      properties: {
        maxBudgetCents: { type: "integer", minimum: 100, maximum: 100000000 },
        maxCarbonGPerKwh: { type: "number", minimum: 0, maximum: 500 },
        requiredCompliance: {
          type: "array",
          maxItems: 10,
          items: { type: "string", enum: [...DeskData.COMPLIANCE_TAGS] },
        },
        preferredRegions: {
          type: "array",
          maxItems: 12,
          items: { type: "string", minLength: 2, maxLength: 40 },
        },
        requireAuditPass: { type: "boolean" },
      },
    };
  }

  static sharedInputSchemas() {
    return {
      get_desk_state: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      get_governance_policies: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      evaluate_policy_fit: {
        type: "object",
        additionalProperties: false,
        required: ["quotes", "maxBudgetCents", "maxCarbonGPerKwh", "requiredCompliance"],
        properties: {
          quotes: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: DeskData.quoteInputSchema(false),
            description: "Signed or candidate compute quotes to verify and rank against the buyer policy envelope.",
          },
          maxBudgetCents: {
            type: "integer",
            minimum: 100,
            maximum: 100000000,
            description: "Maximum total budget in integer USD cents.",
          },
          maxCarbonGPerKwh: {
            type: "number",
            minimum: 0,
            maximum: 500,
            description: "Maximum allowable grid carbon intensity in gCO2e/kWh.",
          },
          requiredCompliance: {
            type: "array",
            maxItems: 10,
            items: { type: "string", enum: [...DeskData.COMPLIANCE_TAGS] },
            description: "Compliance tags every compliant quote must carry.",
          },
          preferredRegions: {
            type: "array",
            maxItems: 12,
            items: { type: "string", minLength: 2, maxLength: 40 },
            description: "Optional preferred datacenter regions for Pareto bonus scoring.",
          },
          requireAuditPass: {
            type: "boolean",
            description: "When true, requires passing cryptographic signature/EcoAudit verification.",
          },
        },
      },
    };
  }
}
