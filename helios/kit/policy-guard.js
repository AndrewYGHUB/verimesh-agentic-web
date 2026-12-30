/**
 * Declarative procurement policy guard, Pareto scorer, and price-drift detector.
 * Strictly aligned with contracts/schemas/policy-envelope.schema.json.
 */

export const DEFAULT_POLICY = Object.freeze({
  maxBudgetCents: 250000,
  maxCarbonGPerKwh: 30,
  requiredCompliance: Object.freeze(["EU-GDPR", "ISO-27001"]),
  preferredRegions: Object.freeze(["NO-West", "IS-Reykjavik", "SE-North"]),
  requireAuditPass: true,
});

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizePolicy(policy) {
  const input = policy && typeof policy === "object" ? policy : {};
  const maxBudgetCents = Number.isFinite(Number(input.maxBudgetCents))
    ? Math.trunc(Number(input.maxBudgetCents))
    : DEFAULT_POLICY.maxBudgetCents;
  const maxCarbonGPerKwh = Number.isFinite(Number(input.maxCarbonGPerKwh))
    ? Number(input.maxCarbonGPerKwh)
    : DEFAULT_POLICY.maxCarbonGPerKwh;
  const requiredCompliance = Array.isArray(input.requiredCompliance)
    ? [...new Set(input.requiredCompliance.map((t) => String(t).trim()).filter(Boolean))]
    : [...DEFAULT_POLICY.requiredCompliance];
  const preferredRegions = Array.isArray(input.preferredRegions)
    ? [...new Set(input.preferredRegions.map((r) => String(r).trim()).filter(Boolean))]
    : [...DEFAULT_POLICY.preferredRegions];
  const requireAuditPass = typeof input.requireAuditPass === "boolean"
    ? input.requireAuditPass
    : DEFAULT_POLICY.requireAuditPass;

  return {
    maxBudgetCents,
    maxCarbonGPerKwh,
    requiredCompliance,
    preferredRegions,
    requireAuditPass,
  };
}

function resolveAuditPassed(auditResult) {
  if (!auditResult || typeof auditResult !== "object") {
    return { provided: false, passed: false, reason: "Missing independent EcoAudit verification." };
  }
  if (auditResult.signatureValid === false) {
    return {
      provided: true,
      passed: false,
      reason: auditResult.reason || "Audit reported invalid quote cryptographic signature.",
    };
  }
  const passed = auditResult.passed === true
    || auditResult.ok === true
    || auditResult.auditPassed === true
    || String(auditResult.verdict || "").toUpperCase() === "PASS";
  return {
    provided: true,
    passed,
    reason: passed ? "Independent EcoAudit passed." : (auditResult.reason || "Independent EcoAudit did not pass."),
  };
}

/**
 * Enforce zero-drift exact price matching before irreversible settlement or reservation.
 *
 * @param {number} expectedTotalCents
 * @param {number} actualTotalCents
 * @returns {{ok: boolean, expectedTotalCents: number, actualTotalCents: number, deltaCents: number | null, reason: string}}
 */
export function checkPriceDrift(expectedTotalCents, actualTotalCents) {
  const expected = Number(expectedTotalCents);
  const actual = Number(actualTotalCents);
  if (!Number.isInteger(expected) || expected < 0 || !Number.isInteger(actual) || actual < 0) {
    return {
      ok: false,
      expectedTotalCents: expected,
      actualTotalCents: actual,
      deltaCents: null,
      reason: "Invalid cents amount: both expectedTotalCents and actualTotalCents must be non-negative integers.",
    };
  }

  const deltaCents = actual - expected;
  if (deltaCents !== 0) {
    const sign = deltaCents > 0 ? "+" : "";
    return {
      ok: false,
      expectedTotalCents: expected,
      actualTotalCents: actual,
      deltaCents,
      reason: `Price drift rejected: expected ${expected} cents, received ${actual} cents (delta ${sign}${deltaCents} cents).`,
    };
  }

  return {
    ok: true,
    expectedTotalCents: expected,
    actualTotalCents: actual,
    deltaCents: 0,
    reason: "Exact price match verified (zero drift).",
  };
}

/**
 * Evaluate a single quote against a buyer policy envelope and optional independent EcoAudit result.
 * Computes hard compliance violations and a deterministic 0-100 Pareto score.
 *
 * @param {object} quote
 * @param {object} [policy=DEFAULT_POLICY]
 * @param {object | null} [auditResult=null]
 * @returns {object}
 */
export function evaluateQuotePolicy(quote, policy = DEFAULT_POLICY, auditResult = null) {
  const effectivePolicy = normalizePolicy(policy);
  const violations = [];

  if (!quote || typeof quote !== "object") {
    return {
      quoteId: null,
      providerId: null,
      passed: false,
      paretoScore: 0,
      regionPreferred: false,
      auditPassed: false,
      checks: {},
      violations: [{ code: "INVALID_QUOTE", field: "quote", message: "Quote must be a valid object." }],
      scoreBreakdown: { priceScore: 0, carbonScore: 0, slaScore: 0, regionBonus: 0, complianceBonus: 0 },
      policy: effectivePolicy,
    };
  }

  const totalCents = Number(quote.totalCents);
  const budgetOk = Number.isFinite(totalCents) && totalCents >= 0 && totalCents <= effectivePolicy.maxBudgetCents;
  if (!budgetOk) {
    violations.push({
      code: "BUDGET_EXCEEDED",
      field: "totalCents",
      actual: totalCents,
      limit: effectivePolicy.maxBudgetCents,
      message: `Quote total ${totalCents} cents exceeds maxBudgetCents ${effectivePolicy.maxBudgetCents}.`,
    });
  }

  const carbonGPerKwh = Number(quote.carbonGPerKwh);
  const carbonOk = Number.isFinite(carbonGPerKwh) && carbonGPerKwh >= 0 && carbonGPerKwh <= effectivePolicy.maxCarbonGPerKwh;
  if (!carbonOk) {
    violations.push({
      code: "CARBON_EXCEEDED",
      field: "carbonGPerKwh",
      actual: carbonGPerKwh,
      limit: effectivePolicy.maxCarbonGPerKwh,
      message: `Carbon intensity ${carbonGPerKwh} gCO2e/kWh exceeds maxCarbonGPerKwh ${effectivePolicy.maxCarbonGPerKwh}.`,
    });
  }

  const quoteTags = Array.isArray(quote.complianceTags) ? quote.complianceTags.map(String) : [];
  const quoteTagSet = new Set(quoteTags);
  const missingCompliance = effectivePolicy.requiredCompliance.filter((tag) => !quoteTagSet.has(tag));
  const complianceOk = missingCompliance.length === 0;
  if (!complianceOk) {
    violations.push({
      code: "COMPLIANCE_MISSING",
      field: "complianceTags",
      missing: missingCompliance,
      message: `Missing required compliance tag(s): ${missingCompliance.join(", ")}.`,
    });
  }

  const region = typeof quote.region === "string" ? quote.region.trim() : "";
  const regionPreferred = effectivePolicy.preferredRegions.length > 0
    && effectivePolicy.preferredRegions.some((pref) => pref.toLowerCase() === region.toLowerCase());

  const auditInfo = resolveAuditPassed(auditResult);
  let auditOk = true;
  if (effectivePolicy.requireAuditPass) {
    if (!auditInfo.provided) {
      auditOk = false;
      violations.push({
        code: "AUDIT_REQUIRED",
        field: "auditResult",
        message: "Policy requires an independent EcoAudit pass before settlement.",
      });
    } else if (!auditInfo.passed) {
      auditOk = false;
      violations.push({
        code: "AUDIT_FAILED",
        field: "auditResult",
        message: auditInfo.reason,
      });
    }
  }

  // Deterministic 0-100 Pareto score breakdown:
  // Price efficiency (0-40) + Carbon efficiency (0-35) + SLA reliability (0-10)
  // + Preferred region fit (0-10) + Compliance completeness (0-5)
  let priceScore = 0;
  if (Number.isFinite(totalCents) && totalCents >= 0 && effectivePolicy.maxBudgetCents > 0) {
    const ratio = totalCents / effectivePolicy.maxBudgetCents;
    priceScore = ratio <= 1
      ? 10 + (1 - ratio) * 30
      : Math.max(0, 10 - (ratio - 1) * 20);
  }

  let carbonScore = 0;
  if (Number.isFinite(carbonGPerKwh) && carbonGPerKwh >= 0) {
    if (effectivePolicy.maxCarbonGPerKwh === 0) {
      carbonScore = carbonGPerKwh === 0 ? 35 : 0;
    } else {
      const ratio = carbonGPerKwh / effectivePolicy.maxCarbonGPerKwh;
      carbonScore = ratio <= 1
        ? 8 + (1 - ratio) * 27
        : Math.max(0, 8 - (ratio - 1) * 16);
    }
  }

  const slaUptimePct = Number(quote.slaUptimePct);
  const slaScore = Number.isFinite(slaUptimePct)
    ? clamp(((slaUptimePct - 95) / 5) * 10, 0, 10)
    : 5;

  const regionBonus = effectivePolicy.preferredRegions.length === 0
    ? 5
    : (regionPreferred ? 10 : 2);

  const complianceBonus = complianceOk
    ? (effectivePolicy.requiredCompliance.length > 0 ? 5 : clamp(quoteTagSet.size, 0, 5))
    : 0;

  const paretoScore = round1(clamp(priceScore + carbonScore + slaScore + regionBonus + complianceBonus, 0, 100));

  return {
    quoteId: quote.quoteId ?? null,
    providerId: quote.providerId ?? null,
    passed: violations.length === 0,
    paretoScore,
    regionPreferred,
    auditPassed: auditInfo.passed,
    checks: {
      budget: { ok: budgetOk, actual: totalCents, limit: effectivePolicy.maxBudgetCents },
      carbon: { ok: carbonOk, actual: carbonGPerKwh, limit: effectivePolicy.maxCarbonGPerKwh },
      compliance: {
        ok: complianceOk,
        required: effectivePolicy.requiredCompliance,
        actual: quoteTags,
        missing: missingCompliance,
      },
      region: {
        preferred: regionPreferred,
        actual: region,
        preferredRegions: effectivePolicy.preferredRegions,
      },
      audit: {
        ok: auditOk,
        required: effectivePolicy.requireAuditPass,
        provided: auditInfo.provided,
        passed: auditInfo.passed,
      },
    },
    violations,
    scoreBreakdown: {
      priceScore: round1(priceScore),
      carbonScore: round1(carbonScore),
      slaScore: round1(slaScore),
      regionBonus: round1(regionBonus),
      complianceBonus: round1(complianceBonus),
    },
    policy: effectivePolicy,
  };
}

function lookupAudit(auditsByQuoteId, quoteId) {
  if (!auditsByQuoteId || !quoteId) return null;
  if (auditsByQuoteId instanceof Map) {
    return auditsByQuoteId.get(quoteId) ?? null;
  }
  if (typeof auditsByQuoteId === "object") {
    return Object.hasOwn(auditsByQuoteId, quoteId) ? auditsByQuoteId[quoteId] : null;
  }
  return null;
}

/**
 * Evaluate and rank an array of quotes against the buyer policy envelope.
 * Compliant quotes always rank ahead of rejected quotes, then by descending Pareto score.
 *
 * @param {object[]} quotes
 * @param {object} [policy=DEFAULT_POLICY]
 * @param {Record<string, object> | Map<string, object>} [auditsByQuoteId={}]
 * @returns {{policy: object, evaluatedCount: number, compliantCount: number, recommended: object | null, ranked: object[]}}
 */
export function rankQuotesByPolicy(quotes, policy = DEFAULT_POLICY, auditsByQuoteId = {}) {
  const effectivePolicy = normalizePolicy(policy);
  const list = Array.isArray(quotes) ? quotes : [];

  const evaluated = list.map((quote) => {
    const audit = lookupAudit(auditsByQuoteId, quote?.quoteId);
    const result = evaluateQuotePolicy(quote, effectivePolicy, audit);
    return {
      ...result,
      quote,
    };
  });

  evaluated.sort((a, b) => {
    if (a.passed !== b.passed) return a.passed ? -1 : 1;
    if (a.paretoScore !== b.paretoScore) return b.paretoScore - a.paretoScore;
    const costA = Number.isFinite(Number(a.quote?.totalCents)) ? Number(a.quote.totalCents) : Number.MAX_SAFE_INTEGER;
    const costB = Number.isFinite(Number(b.quote?.totalCents)) ? Number(b.quote.totalCents) : Number.MAX_SAFE_INTEGER;
    if (costA !== costB) return costA - costB;
    const carbonA = Number.isFinite(Number(a.quote?.carbonGPerKwh)) ? Number(a.quote.carbonGPerKwh) : Number.MAX_SAFE_INTEGER;
    const carbonB = Number.isFinite(Number(b.quote?.carbonGPerKwh)) ? Number(b.quote.carbonGPerKwh) : Number.MAX_SAFE_INTEGER;
    if (carbonA !== carbonB) return carbonA - carbonB;
    return String(a.quoteId || "").localeCompare(String(b.quoteId || ""));
  });

  const ranked = evaluated.map((entry, index) => ({
    rank: index + 1,
    ...entry,
  }));
  const compliant = ranked.filter((entry) => entry.passed);

  return {
    policy: effectivePolicy,
    evaluatedCount: ranked.length,
    compliantCount: compliant.length,
    recommended: compliant[0] || null,
    ranked,
  };
}
