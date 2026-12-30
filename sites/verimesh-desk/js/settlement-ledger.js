/**
 * Deterministic settlement ledger, ECDSA P-256 receipt signer, quote verifier,
 * policy evaluator, and tiered cancellation engine for VeriMesh Procurement Desk.
 * Shared identically by manual UI (js/app.js), site-actions.js, and bridge-actions.js.
 */
import {
  canonicalJson,
  sha256Hex,
  getOrCreateSiteIdentity,
  signEnvelope,
  verifyEnvelope,
} from "../kit/crypto-receipt.js";
import {
  DEFAULT_POLICY,
  evaluateQuotePolicy,
  rankQuotesByPolicy,
  checkPriceDrift,
} from "../kit/policy-guard.js";
import {
  buildQuoteComparisonPresentation,
  buildReceiptInfoPresentation,
} from "../kit/cruse-builders.js";
import { DeskData } from "./data.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RECEIPT_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function sanitizePolicySnapshot(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const out = {};
  if (Number.isInteger(input.maxBudgetCents) && input.maxBudgetCents >= 100 && input.maxBudgetCents <= 100000000) {
    out.maxBudgetCents = input.maxBudgetCents;
  }
  if (typeof input.maxCarbonGPerKwh === "number" && Number.isFinite(input.maxCarbonGPerKwh) && input.maxCarbonGPerKwh >= 0 && input.maxCarbonGPerKwh <= 500) {
    out.maxCarbonGPerKwh = input.maxCarbonGPerKwh;
  }
  if (Array.isArray(input.requiredCompliance)) {
    out.requiredCompliance = [...new Set(
      input.requiredCompliance.filter((tag) => DeskData.COMPLIANCE_TAGS.includes(tag)),
    )];
  }
  if (Array.isArray(input.preferredRegions)) {
    out.preferredRegions = [...new Set(
      input.preferredRegions.map((r) => String(r).trim()).filter((r) => r.length >= 2 && r.length <= 40),
    )];
  }
  if (typeof input.requireAuditPass === "boolean") {
    out.requireAuditPass = input.requireAuditPass;
  }
  return Object.keys(out).length ? out : null;
}

function generateReceiptId() {
  const bytes = new Uint8Array(8);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = "";
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += RECEIPT_ALPHABET[bytes[i] % RECEIPT_ALPHABET.length];
  }
  return `VMR-${suffix}`;
}

export class SettlementLedger {
  constructor({
    storageKey = "verimesh_desk_ledger_v1",
    identityStorageKey = "verimesh_desk_identity_v1",
    storage = null,
    nowFn = () => new Date(),
  } = {}) {
    this.storageKey = storageKey;
    this.identityStorageKey = identityStorageKey;
    this.storage = storage || (typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null);
    this.nowFn = nowFn;
    this.identity = null;
    this.receipts = new Map();
    this.referenceQuotes = [];
    this.activePolicy = structuredClone({
      maxBudgetCents: DEFAULT_POLICY.maxBudgetCents,
      maxCarbonGPerKwh: DEFAULT_POLICY.maxCarbonGPerKwh,
      requiredCompliance: [...DEFAULT_POLICY.requiredCompliance],
      preferredRegions: [...DEFAULT_POLICY.preferredRegions],
      requireAuditPass: DEFAULT_POLICY.requireAuditPass,
    });
    this._initPromise = null;
  }

  async init() {
    if (this._initPromise) {
      return this._initPromise;
    }
    this._initPromise = this._bootstrap();
    return this._initPromise;
  }

  async _bootstrap() {
    this.identity = await getOrCreateSiteIdentity(this.identityStorageKey, "verimesh-desk-signer");
    this._loadStoredReceipts();

    // Ensure seed receipt VMR-SEED01 exists and carries a valid ECDSA P-256 signature.
    const existingSeed = this.receipts.get(DeskData.SEED_SETTLEMENT_SPEC.receiptId);
    let seedValid = false;
    if (existingSeed) {
      const verified = await verifyEnvelope(existingSeed);
      seedValid = verified.ok;
    }
    if (!seedValid) {
      const signedSeed = await signEnvelope(structuredClone(DeskData.SEED_SETTLEMENT_SPEC), this.identity);
      this.receipts.set(signedSeed.receiptId, signedSeed);
      this._persistReceipts();
    }

    // Build and sign the 2 offline reference quotes with strict signed-quote.schema.json compliance.
    const now = this.nowFn();
    const startDate = DeskData.addDaysIsoDate(3, now);
    const issuedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 7 * 86400000).toISOString();
    const signedQuotes = [];
    for (const spec of DeskData.REFERENCE_QUOTE_SPECS) {
      const payload = {
        ...structuredClone(spec),
        startDate,
        issuedAt,
        expiresAt,
      };
      signedQuotes.push(await signEnvelope(payload, this.identity));
    }
    this.referenceQuotes = signedQuotes;
    return this;
  }

  _loadStoredReceipts() {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (item && typeof item === "object" && typeof item.receiptId === "string") {
          this.receipts.set(item.receiptId.toUpperCase(), item);
        }
      }
    } catch {
      // Ignore corrupt browser storage entries and re-seed cleanly.
    }
  }

  _persistReceipts() {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.listReceipts()));
    } catch {
      // Non-fatal in private browsing or restricted storage environments.
    }
  }

  setActivePolicy(policy) {
    const clean = sanitizePolicySnapshot(policy);
    if (!clean) {
      return { ok: false, reason: "Invalid buyer policy parameters." };
    }
    this.activePolicy = {
      maxBudgetCents: clean.maxBudgetCents ?? this.activePolicy.maxBudgetCents,
      maxCarbonGPerKwh: clean.maxCarbonGPerKwh ?? this.activePolicy.maxCarbonGPerKwh,
      requiredCompliance: clean.requiredCompliance ?? this.activePolicy.requiredCompliance,
      preferredRegions: clean.preferredRegions ?? this.activePolicy.preferredRegions,
      requireAuditPass: clean.requireAuditPass ?? this.activePolicy.requireAuditPass,
    };
    return { ok: true, policy: structuredClone(this.activePolicy) };
  }

  getActivePolicy() {
    return structuredClone(this.activePolicy);
  }

  getReferenceQuotes() {
    return structuredClone(this.referenceQuotes);
  }

  findReferenceQuote(quoteId) {
    const normalized = String(quoteId || "").trim().toUpperCase();
    return this.referenceQuotes.find((q) => q.quoteId.toUpperCase() === normalized) || null;
  }

  listReceipts() {
    return [...this.receipts.values()].sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
  }

  computeCancellationFee(receipt, atTime = this.nowFn()) {
    const issuedMs = Date.parse(receipt.issuedAt);
    const nowMs = atTime instanceof Date ? atTime.getTime() : Date.parse(String(atTime));
    const elapsedHours = Number.isFinite(issuedMs) && Number.isFinite(nowMs)
      ? Math.max(0, (nowMs - issuedMs) / 3600000)
      : 0;

    if (elapsedHours <= DeskData.CANCELLATION_POLICY.freeWindowHours) {
      return {
        feeCents: 0,
        feeFormatted: DeskData.formatUsd(0),
        feeRatePct: 0,
        elapsedHours: round2(elapsedHours),
        tier: "free-24h",
        rule: "0% free cancellation within 24 hours of receipt issuance",
      };
    }

    const feeCents = Math.round(Number(receipt.totalCents) * DeskData.CANCELLATION_POLICY.afterWindowRate);
    return {
      feeCents,
      feeFormatted: DeskData.formatUsd(feeCents),
      feeRatePct: 10,
      elapsedHours: round2(elapsedHours),
      tier: "standard-10pct",
      rule: "10% cancellation fee more than 24 hours after receipt issuance",
    };
  }

  async evaluatePolicyFit(args = {}) {
    await this.init();
    const quotes = Array.isArray(args.quotes) ? args.quotes : this.getReferenceQuotes();
    if (!quotes.length) {
      return { ok: false, reason: "Provide at least one quote to evaluate policy fit.", field: "quotes" };
    }

    const policy = {
      maxBudgetCents: Number.isInteger(args.maxBudgetCents) ? args.maxBudgetCents : this.activePolicy.maxBudgetCents,
      maxCarbonGPerKwh: typeof args.maxCarbonGPerKwh === "number" ? args.maxCarbonGPerKwh : this.activePolicy.maxCarbonGPerKwh,
      requiredCompliance: Array.isArray(args.requiredCompliance) ? args.requiredCompliance : this.activePolicy.requiredCompliance,
      preferredRegions: Array.isArray(args.preferredRegions) ? args.preferredRegions : this.activePolicy.preferredRegions,
      requireAuditPass: typeof args.requireAuditPass === "boolean" ? args.requireAuditPass : this.activePolicy.requireAuditPass,
    };

    const auditsByQuoteId = {};
    const signatureChecks = {};
    for (const quote of quotes) {
      if (!quote || typeof quote !== "object" || !quote.quoteId) continue;
      const hasSig = Boolean(quote.signatureB64 && quote.publicKeyJwk && quote.intentHashSha256);
      if (hasSig) {
        const ver = await verifyEnvelope(quote);
        signatureChecks[quote.quoteId] = ver;
        auditsByQuoteId[quote.quoteId] = {
          ok: ver.ok,
          passed: ver.ok,
          signatureValid: ver.ok,
          reason: ver.ok ? "Offline ECDSA P-256 signature verified." : ver.reason,
        };
      }
    }

    const ranking = rankQuotesByPolicy(quotes, policy, auditsByQuoteId);
    return {
      ok: true,
      policy: ranking.policy,
      evaluatedCount: ranking.evaluatedCount,
      compliantCount: ranking.compliantCount,
      recommended: ranking.recommended,
      ranked: ranking.ranked,
      signatureChecks,
    };
  }

  async buildComparisonView(args = {}) {
    await this.init();
    const quotes = Array.isArray(args.quotes) && args.quotes.length
      ? args.quotes
      : this.getReferenceQuotes();
    const evaluation = await this.evaluatePolicyFit({
      quotes,
      ...this.activePolicy,
    });
    const presentation = buildQuoteComparisonPresentation(quotes, evaluation);
    return {
      ok: true,
      presentation,
      evaluation,
    };
  }

  async lookupSettlement(receiptId, buyerEmail) {
    await this.init();
    const normalizedId = String(receiptId || "").trim().toUpperCase();
    const normalizedEmail = String(buyerEmail || "").trim().toLowerCase();
    if (!normalizedId) {
      return { ok: false, reason: "Enter a settlement receiptId (such as VMR-SEED01).", field: "receiptId" };
    }
    if (!normalizedEmail || !EMAIL_RE.test(normalizedEmail)) {
      return { ok: false, reason: "Enter a valid buyerEmail matching the receipt.", field: "buyerEmail" };
    }

    const receipt = this.receipts.get(normalizedId);
    if (!receipt || String(receipt.buyerEmail || "").trim().toLowerCase() !== normalizedEmail) {
      return {
        ok: false,
        reason: `No settlement receipt found for ${normalizedId} and ${normalizedEmail}.`,
        field: "receiptId",
      };
    }

    const cancellation = this.computeCancellationFee(receipt);
    const verified = await verifyEnvelope(receipt);
    return {
      ok: true,
      receipt: structuredClone(receipt),
      status: receipt.status,
      revocable: receipt.status === "committed",
      cancellation,
      verification: verified,
      note: receipt.status === "revoked"
        ? `Already revoked (${receipt.revokeReason || "no reason recorded"}).`
        : `${cancellation.feeFormatted} (${cancellation.rule}).`,
    };
  }

  async checkCommit(args = {}, context = {}) {
    await this.init();
    const quoteId = String(args.quoteId || "").trim();
    const providerId = String(args.providerId || "").trim();
    const clusterId = String(args.clusterId || "").trim();
    const gpuHours = Number(args.gpuHours);
    const expectedTotalCents = Number(args.expectedTotalCents);
    const carbonGPerKwh = Number(args.carbonGPerKwh);
    const buyerOrg = String(args.buyerOrg || "").trim();
    const buyerEmail = String(args.buyerEmail || "").trim();

    if (quoteId.length < 3 || quoteId.length > 32) {
      return { ok: false, reason: "quoteId must be 3 to 32 characters.", field: "quoteId" };
    }
    if (!DeskData.SETTLEMENT_PROVIDERS.includes(providerId)) {
      return { ok: false, reason: `providerId must be one of: ${DeskData.SETTLEMENT_PROVIDERS.join(", ")}.`, field: "providerId" };
    }
    if (clusterId.length < 2 || clusterId.length > 48) {
      return { ok: false, reason: "clusterId must be 2 to 48 characters.", field: "clusterId" };
    }
    if (!Number.isInteger(gpuHours) || gpuHours < 10 || gpuHours > 100000) {
      return { ok: false, reason: "gpuHours must be an integer between 10 and 100000.", field: "gpuHours" };
    }
    if (!Number.isInteger(expectedTotalCents) || expectedTotalCents < 0 || expectedTotalCents > 100000000) {
      return { ok: false, reason: "expectedTotalCents must be a non-negative integer in USD cents.", field: "expectedTotalCents" };
    }
    if (!Number.isFinite(carbonGPerKwh) || carbonGPerKwh < 0 || carbonGPerKwh > 500) {
      return { ok: false, reason: "carbonGPerKwh must be between 0 and 500.", field: "carbonGPerKwh" };
    }
    if (buyerOrg.length < 1 || buyerOrg.length > 80) {
      return { ok: false, reason: "buyerOrg is required (1 to 80 characters).", field: "buyerOrg" };
    }
    if (!EMAIL_RE.test(buyerEmail) || buyerEmail.length > 120) {
      return { ok: false, reason: "buyerEmail must be a valid email address.", field: "buyerEmail" };
    }

    const signedQuote = args.signedQuote && typeof args.signedQuote === "object" ? args.signedQuote : null;
    let signatureVerified = null;
    if (signedQuote) {
      const sigCheck = await verifyEnvelope(signedQuote);
      if (!sigCheck.ok) {
        return {
          ok: false,
          reason: `Signed quote rejected — ECDSA verification failed: ${sigCheck.reason}`,
          field: "signedQuote",
        };
      }
      signatureVerified = sigCheck;

      if (signedQuote.quoteId && String(signedQuote.quoteId) !== quoteId) {
        return {
          ok: false,
          reason: `Quote ID mismatch: argument "${quoteId}" does not match signed quote "${signedQuote.quoteId}".`,
          field: "quoteId",
        };
      }
      if (signedQuote.providerId && String(signedQuote.providerId) !== providerId) {
        return {
          ok: false,
          reason: `Provider mismatch: argument "${providerId}" does not match signed quote "${signedQuote.providerId}".`,
          field: "providerId",
        };
      }
      if (signedQuote.clusterId && String(signedQuote.clusterId) !== clusterId) {
        return {
          ok: false,
          reason: `Cluster mismatch: argument "${clusterId}" does not match signed quote "${signedQuote.clusterId}".`,
          field: "clusterId",
        };
      }

      const drift = checkPriceDrift(expectedTotalCents, signedQuote.totalCents);
      if (!drift.ok) {
        return {
          ok: false,
          reason: drift.reason,
          field: "expectedTotalCents",
        };
      }

      if (Math.abs(carbonGPerKwh - Number(signedQuote.carbonGPerKwh)) > 0.05) {
        return {
          ok: false,
          reason: `Carbon intensity mismatch: expected ${carbonGPerKwh} gCO2e/kWh, signed quote specifies ${signedQuote.carbonGPerKwh} gCO2e/kWh.`,
          field: "carbonGPerKwh",
        };
      }

      if (signedQuote.expiresAt && Date.parse(signedQuote.expiresAt) < this.nowFn().getTime()) {
        return {
          ok: false,
          reason: `Signed quote ${signedQuote.quoteId} expired at ${signedQuote.expiresAt}.`,
          field: "signedQuote",
        };
      }
    }

    const policySnapshot = sanitizePolicySnapshot(args.policySnapshot);
    if (policySnapshot) {
      const candidate = signedQuote
        ? signedQuote
        : {
            quoteId,
            providerId,
            clusterId,
            gpuHours,
            totalCents: expectedTotalCents,
            carbonGPerKwh,
            complianceTags: [...(policySnapshot.requiredCompliance || [])],
            region: policySnapshot.preferredRegions?.[0] || "",
            slaUptimePct: 99.9,
          };
      const effectiveEvalPolicy = {
        ...policySnapshot,
        requireAuditPass: signedQuote ? (policySnapshot.requireAuditPass ?? true) : false,
      };
      const auditResult = signedQuote
        ? { ok: true, passed: true, signatureValid: true, reason: "Verified offline ECDSA P-256 signature." }
        : null;
      const evalRes = evaluateQuotePolicy(candidate, effectiveEvalPolicy, auditResult);
      if (!evalRes.passed) {
        return {
          ok: false,
          reason: `Policy guard rejected settlement: ${evalRes.violations.map((v) => v.message).join(" ")}`,
          field: "policySnapshot",
          violations: evalRes.violations,
        };
      }
    }

    const totalCarbonKg = signedQuote && Number.isFinite(Number(signedQuote.totalCarbonKg))
      ? round2(signedQuote.totalCarbonKg)
      : DeskData.estimateTotalCarbonKg(gpuHours, carbonGPerKwh);

    const slyData = context?.slyData && typeof context.slyData === "object" ? context.slyData : {};
    const boundPrivateTokens = [];
    if (slyData.nordgrid_reservation_token) boundPrivateTokens.push("nordgrid_reservation_token");
    if (slyData.escrow_receipt_id) boundPrivateTokens.push("escrow_receipt_id");

    return {
      ok: true,
      normalized: {
        quoteId,
        providerId,
        clusterId,
        gpuHours,
        expectedTotalCents,
        carbonGPerKwh: round2(carbonGPerKwh),
        buyerOrg,
        buyerEmail,
        policySnapshot,
      },
      totalCarbonKg,
      signatureVerified,
      boundPrivateTokens,
      cancellationPreview: "0% free within 24h; 10% after 24h",
    };
  }

  async commitSettlement(args = {}, context = {}) {
    await this.init();
    const check = await this.checkCommit(args, context);
    if (!check.ok) {
      return check;
    }

    // Bind private sly_data tokens strictly via one-way SHA-256 digest (never echo plaintext tokens).
    const slyData = context?.slyData && typeof context.slyData === "object" ? context.slyData : {};
    const nordgridToken = slyData.nordgrid_reservation_token ? String(slyData.nordgrid_reservation_token) : null;
    const escrowId = slyData.escrow_receipt_id ? String(slyData.escrow_receipt_id) : null;

    const auditMaterial = {
      quoteId: check.normalized.quoteId,
      providerId: check.normalized.providerId,
      clusterId: check.normalized.clusterId,
      totalCents: check.normalized.expectedTotalCents,
      quoteIntentHash: args.signedQuote?.intentHashSha256 || null,
      nordgridReservationTokenSha256: nordgridToken ? await sha256Hex(nordgridToken) : null,
      escrowReceiptIdSha256: escrowId ? await sha256Hex(escrowId) : null,
    };
    const auditDigest = `sha256:${await sha256Hex(canonicalJson(auditMaterial))}`;

    let receiptId = generateReceiptId();
    while (this.receipts.has(receiptId)) {
      receiptId = generateReceiptId();
    }

    const payload = {
      schemaVersion: "oaw-receipt/1.0",
      receiptId,
      actionType: "settlement_commit",
      status: "committed",
      quoteId: check.normalized.quoteId,
      providerId: check.normalized.providerId,
      clusterId: check.normalized.clusterId,
      gpuHours: check.normalized.gpuHours,
      buyerOrg: check.normalized.buyerOrg,
      buyerEmail: check.normalized.buyerEmail,
      totalCents: check.normalized.expectedTotalCents,
      cancellationFeeCents: 0,
      carbonGPerKwh: check.normalized.carbonGPerKwh,
      totalCarbonKg: check.totalCarbonKg,
      auditDigest,
      issuedAt: this.nowFn().toISOString(),
    };
    if (check.normalized.policySnapshot) {
      payload.policySnapshot = check.normalized.policySnapshot;
    }

    const receipt = await signEnvelope(payload, this.identity);
    this.receipts.set(receipt.receiptId, receipt);
    this._persistReceipts();
    this._dispatchReceiptEvent(receipt);

    const presentation = buildReceiptInfoPresentation(receipt, {
      ok: true,
      keyFingerprint: receipt.keyFingerprint,
      intentHashSha256: receipt.intentHashSha256,
    });

    return {
      ok: true,
      receipt: structuredClone(receipt),
      privateTokenBindingsCount: check.boundPrivateTokens.length,
      presentation,
    };
  }

  async checkRevoke(args = {}) {
    await this.init();
    const receiptId = String(args.receiptId || "").trim().toUpperCase();
    const buyerEmail = String(args.buyerEmail || "").trim();
    const expectedFeeCents = Number(args.expectedFeeCents);
    const reasonText = String(args.reason || "").trim();

    if (!reasonText || reasonText.length > 300) {
      return { ok: false, reason: "Provide a revocation reason (1 to 300 characters).", field: "reason" };
    }
    if (!Number.isInteger(expectedFeeCents) || expectedFeeCents < 0) {
      return { ok: false, reason: "expectedFeeCents must be a non-negative integer from lookup_settlement.", field: "expectedFeeCents" };
    }

    const found = await this.lookupSettlement(receiptId, buyerEmail);
    if (!found.ok) {
      return found;
    }
    if (found.receipt.status === "revoked") {
      return { ok: false, reason: `Settlement ${found.receipt.receiptId} has already been revoked.`, field: "receiptId" };
    }

    const feeDrift = checkPriceDrift(expectedFeeCents, found.cancellation.feeCents);
    if (!feeDrift.ok) {
      return {
        ok: false,
        reason: `Cancellation fee mismatch: expected ${expectedFeeCents} cents, current deterministic fee is ${found.cancellation.feeCents} cents (${found.cancellation.rule}). Run lookup_settlement again before revoking.`,
        field: "expectedFeeCents",
      };
    }

    return {
      ok: true,
      receipt: found.receipt,
      cancellation: found.cancellation,
      reasonText,
    };
  }

  async revokeSettlement(args = {}) {
    await this.init();
    const check = await this.checkRevoke(args);
    if (!check.ok) {
      return check;
    }

    const prior = check.receipt;
    const auditDigest = `sha256:${await sha256Hex(canonicalJson({
      priorReceiptId: prior.receiptId,
      priorIntentHashSha256: prior.intentHashSha256,
      cancellationFeeCents: check.cancellation.feeCents,
      revokeReason: check.reasonText,
    }))}`;

    const payload = {
      schemaVersion: "oaw-receipt/1.0",
      receiptId: prior.receiptId,
      actionType: "settlement_revoke",
      status: "revoked",
      quoteId: prior.quoteId,
      providerId: prior.providerId,
      clusterId: prior.clusterId,
      gpuHours: prior.gpuHours,
      buyerOrg: prior.buyerOrg,
      buyerEmail: prior.buyerEmail,
      totalCents: prior.totalCents,
      cancellationFeeCents: check.cancellation.feeCents,
      carbonGPerKwh: prior.carbonGPerKwh,
      totalCarbonKg: prior.totalCarbonKg,
      revokeReason: check.reasonText,
      auditDigest,
      issuedAt: this.nowFn().toISOString(),
    };
    if (prior.policySnapshot) {
      payload.policySnapshot = prior.policySnapshot;
    }

    const revokedReceipt = await signEnvelope(payload, this.identity);
    this.receipts.set(revokedReceipt.receiptId, revokedReceipt);
    this._persistReceipts();
    this._dispatchReceiptEvent(revokedReceipt);

    return {
      ok: true,
      receipt: structuredClone(revokedReceipt),
      cancellation: check.cancellation,
    };
  }

  _dispatchReceiptEvent(receipt) {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("verimesh:receipt-issued", { detail: structuredClone(receipt) }));
    }
  }
}
