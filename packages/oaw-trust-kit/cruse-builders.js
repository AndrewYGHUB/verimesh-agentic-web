/**
 * CRUSE v1 generative UI builders for VeriMesh procurement flows.
 * All returned presentations conform strictly to runtime/cruse.js normalizePresentation() with 0 issues.
 */

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function formatUsd(cents) {
  const num = Number(cents);
  if (!Number.isFinite(num)) return "$0.00";
  return `$${(num / 100).toFixed(2)}`;
}

function indexEvaluations(policyEvaluation) {
  const map = new Map();
  if (!policyEvaluation) return map;

  if (Array.isArray(policyEvaluation)) {
    for (const item of policyEvaluation) {
      if (item && typeof item === "object" && item.quoteId) {
        map.set(item.quoteId, item);
      }
    }
    return map;
  }

  if (Array.isArray(policyEvaluation.ranked)) {
    for (const item of policyEvaluation.ranked) {
      if (item && typeof item === "object" && item.quoteId) {
        map.set(item.quoteId, item);
      }
    }
    return map;
  }

  if (policyEvaluation instanceof Map) {
    return policyEvaluation;
  }

  if (typeof policyEvaluation === "object") {
    if (policyEvaluation.quoteId) {
      map.set(policyEvaluation.quoteId, policyEvaluation);
    } else {
      for (const [k, v] of Object.entries(policyEvaluation)) {
        if (v && typeof v === "object") {
          map.set(k, v);
        }
      }
    }
  }
  return map;
}

function quoteLabel(quote, index) {
  const provider = quote.providerName || quote.providerId || `Provider ${index + 1}`;
  const cluster = quote.clusterId ? ` (${quote.clusterId})` : "";
  return `${provider}${cluster}`;
}

/**
 * Build a CRUSE v1 multi-component presentation (bar chart + comparison table + choice picker)
 * comparing signed compute quotes and their policy evaluation outcomes.
 *
 * @param {object[]} quotes
 * @param {object | object[] | Map<string, object> | null} [policyEvaluation=null]
 * @returns {{version: 1, components: object[]}}
 */
export function buildQuoteComparisonPresentation(quotes, policyEvaluation = null) {
  const list = Array.isArray(quotes) ? quotes.filter((q) => q && typeof q === "object") : [];
  if (list.length === 0) {
    return {
      version: 1,
      components: [
        {
          id: "quote-comparison-empty",
          kind: "info",
          title: "Compute Quote Comparison",
          fields: {
            Status: "No signed compute quotes are available to compare yet.",
          },
        },
      ],
    };
  }

  const evalMap = indexEvaluations(policyEvaluation);
  const labels = list.map((q, idx) => quoteLabel(q, idx));
  const totalUsdValues = list.map((q) => {
    const cents = Number(q.totalCents);
    return Number.isFinite(cents) ? round2(cents / 100) : 0;
  });
  const carbonValues = list.map((q) => {
    const carbon = Number(q.carbonGPerKwh);
    return Number.isFinite(carbon) ? round2(carbon) : 0;
  });

  let lowestCostIdx = 0;
  let lowestCarbonIdx = 0;
  for (let i = 1; i < list.length; i += 1) {
    if (totalUsdValues[i] < totalUsdValues[lowestCostIdx]) lowestCostIdx = i;
    if (carbonValues[i] < carbonValues[lowestCarbonIdx]) lowestCarbonIdx = i;
  }

  const chartSummary = `Compared ${list.length} signed quote(s): lowest cost is ${labels[lowestCostIdx]} at $${totalUsdValues[lowestCostIdx].toFixed(2)}, and lowest carbon intensity is ${labels[lowestCarbonIdx]} at ${carbonValues[lowestCarbonIdx]} gCO2e/kWh.`;

  const chartComponent = {
    id: "quote-cost-carbon-chart",
    kind: "chart",
    chartType: "bar",
    title: "Signed Compute Quotes: Total Cost vs Carbon Intensity",
    unit: "USD / gCO2e per kWh",
    summary: chartSummary,
    labels,
    series: [
      { name: "Total Cost (USD)", values: totalUsdValues },
      { name: "Carbon Intensity (gCO2e/kWh)", values: carbonValues },
    ],
  };

  const columns = [
    "Quote ID",
    "Provider",
    "Cluster",
    "Region",
    "GPU Hours",
    "Total (USD)",
    "Carbon (gCO2e/kWh)",
    "SLA (%)",
    "Policy Status",
    "Pareto Score",
  ];

  const rows = list.map((q) => {
    const ev = evalMap.get(q.quoteId) || null;
    const policyStatus = ev
      ? (ev.passed ? "PASS" : `FAIL (${(ev.violations || []).map((v) => v.code).join(", ") || "POLICY"})`)
      : "UNSCORED";
    const paretoScore = ev && Number.isFinite(ev.paretoScore) ? ev.paretoScore : null;

    return [
      String(q.quoteId || "N/A"),
      String(q.providerName || q.providerId || "Unknown"),
      String(q.clusterId || "N/A"),
      String(q.region || "N/A"),
      Number.isFinite(Number(q.gpuHours)) ? Number(q.gpuHours) : 0,
      formatUsd(q.totalCents),
      Number.isFinite(Number(q.carbonGPerKwh)) ? round2(q.carbonGPerKwh) : 0,
      Number.isFinite(Number(q.slaUptimePct)) ? round2(q.slaUptimePct) : 99,
      policyStatus,
      paretoScore,
    ];
  });

  const tableComponent = {
    id: "quote-comparison-table",
    kind: "table",
    title: "Signed Compute Quote Breakdown",
    columns,
    rows,
  };

  const choiceOptions = list.map((q, idx) => {
    const ev = evalMap.get(q.quoteId) || null;
    const statusText = ev ? (ev.passed ? `Policy PASS · Score ${ev.paretoScore}/100` : "Policy FAIL") : "Pending policy check";
    return {
      id: `opt-${idx + 1}`,
      value: String(q.quoteId || `quote-${idx + 1}`),
      label: `${quoteLabel(q, idx)} — ${formatUsd(q.totalCents)} (${Number(q.carbonGPerKwh ?? 0)} gCO2e/kWh)`,
      description: `${q.gpuModel || "GPU"} · ${q.gpuHours ?? 0} GPU-hrs · ${q.region || "N/A"} · ${statusText}`,
    };
  });

  const choiceComponent = {
    id: "quote-selection-choice",
    kind: "choice",
    title: "Select a Candidate Quote",
    prompt: "Choose a signed quote to reserve capacity, open arbitration escrow, or proceed to settlement.",
    options: choiceOptions,
  };

  return {
    version: 1,
    components: [chartComponent, tableComponent, choiceComponent],
  };
}

/**
 * Build a single consolidated CRUSE v1 intake form collecting missing compute procurement parameters.
 *
 * @param {object} [defaults={}]
 * @returns {{version: 1, components: object[]}}
 */
export function buildProcurementIntakeForm(defaults = {}) {
  const d = defaults && typeof defaults === "object" ? defaults : {};
  const gpuModels = ["H100-SXM", "B200-HGX", "A100-80GB", "L40S"];
  const tiers = ["spot-flex", "reserved-sla", "dedicated-burst"];
  const complianceEnum = ["EU-GDPR", "ISO-27001", "SOC2-Type2", "RE100-Verified", "Zero-Egress"];

  const defaultGpuModel = gpuModels.includes(d.gpuModel) ? d.gpuModel : "H100-SXM";
  const defaultGpuHours = Number.isInteger(d.gpuHours) && d.gpuHours >= 10 && d.gpuHours <= 100000 ? d.gpuHours : 500;
  const defaultStartDate = typeof d.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.startDate)
    ? d.startDate
    : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const defaultPriorityTier = tiers.includes(d.priorityTier) ? d.priorityTier : "reserved-sla";
  const defaultBudgetUsd = Number.isFinite(Number(d.maxBudgetUsd))
    ? Number(d.maxBudgetUsd)
    : (Number.isFinite(Number(d.maxBudgetCents)) ? round2(Number(d.maxBudgetCents) / 100) : 2500);
  const defaultCarbonCap = Number.isFinite(Number(d.maxCarbonGPerKwh)) ? Number(d.maxCarbonGPerKwh) : 30;
  const defaultCompliance = Array.isArray(d.requiredCompliance)
    ? d.requiredCompliance.filter((tag) => complianceEnum.includes(tag))
    : ["EU-GDPR", "ISO-27001"];
  const defaultRequireAudit = typeof d.requireAuditPass === "boolean" ? d.requireAuditPass : true;

  return {
    version: 1,
    components: [
      {
        id: "procurement-intake-form",
        kind: "form",
        title: "Verifiable Green Compute Procurement Request",
        description: "Provide workload specifications and policy constraints to query federated compute providers.",
        schema: {
          type: "object",
          properties: {
            gpuModel: {
              type: "string",
              title: "GPU Model",
              enum: gpuModels,
              default: defaultGpuModel,
            },
            gpuHours: {
              type: "integer",
              title: "GPU Hours",
              minimum: 10,
              maximum: 100000,
              default: defaultGpuHours,
            },
            startDate: {
              type: "string",
              title: "Start Date (YYYY-MM-DD)",
              default: defaultStartDate,
            },
            priorityTier: {
              type: "string",
              title: "Priority Tier",
              enum: tiers,
              default: defaultPriorityTier,
            },
            maxBudgetUsd: {
              type: "number",
              title: "Maximum Budget (USD)",
              minimum: 1,
              maximum: 1000000,
              default: defaultBudgetUsd,
            },
            maxCarbonGPerKwh: {
              type: "number",
              title: "Maximum Carbon Intensity (gCO2e/kWh)",
              minimum: 0,
              maximum: 500,
              default: defaultCarbonCap,
            },
            requiredCompliance: {
              type: "array",
              title: "Required Compliance Certifications",
              items: {
                type: "string",
                enum: complianceEnum,
              },
              default: defaultCompliance,
            },
            requireAuditPass: {
              type: "boolean",
              title: "Require Independent EcoAudit Pass",
              default: defaultRequireAudit,
            },
          },
          required: ["gpuModel", "gpuHours", "startDate", "maxBudgetUsd", "maxCarbonGPerKwh"],
        },
      },
    ],
  };
}

/**
 * Build a CRUSE v1 info + markdown audit report presentation for a verifiable ECDSA receipt.
 *
 * @param {object} receipt
 * @param {{ok?: boolean, reason?: string, keyFingerprint?: string, intentHashSha256?: string} | null} [verified=null]
 * @returns {{version: 1, components: object[]}}
 */
export function buildReceiptInfoPresentation(receipt, verified = null) {
  const r = receipt && typeof receipt === "object" ? receipt : {};
  const verificationLabel = verified === null || verified === undefined
    ? "UNVERIFIED (Offline check not yet executed)"
    : (verified.ok
      ? `VERIFIED (${r.signatureAlg || "ECDSA-P256-SHA256"})`
      : `FAILED: ${verified.reason || "Signature check failed"}`);

  const fields = {
    "Receipt ID": String(r.receiptId || "N/A"),
    "Action Type": String(r.actionType || "unknown"),
    "Status": String(r.status || "unknown"),
    "Quote ID": String(r.quoteId || "N/A"),
    "Provider": String(r.providerId || "N/A"),
    "Cluster": String(r.clusterId || "N/A"),
    "GPU Hours": String(r.gpuHours ?? "N/A"),
    "Total Amount": formatUsd(r.totalCents),
    "Cancellation Fee": formatUsd(r.cancellationFeeCents ?? 0),
    "Carbon Intensity": `${r.carbonGPerKwh ?? 0} gCO2e/kWh`,
    "Total Carbon": `${r.totalCarbonKg ?? 0} kgCO2e`,
    "Buyer Organization": String(r.buyerOrg || "N/A"),
    "Issued At (UTC)": String(r.issuedAt || "N/A"),
    "Key Fingerprint": String(r.keyFingerprint || "N/A"),
    "Intent Hash (SHA-256)": String(r.intentHashSha256 || "N/A"),
    "Verification": verificationLabel,
  };

  if (r.auditDigest) {
    fields["Audit Digest"] = String(r.auditDigest);
  }
  if (r.revokeReason) {
    fields["Revoke Reason"] = String(r.revokeReason);
  }
  if (r.disputeWindowHours !== undefined) {
    fields["Dispute Window"] = `${r.disputeWindowHours} hours`;
  }

  const markdownLines = [
    `### Verifiable Receipt \`${r.receiptId || "N/A"}\``,
    "",
    `- **Verification**: ${verificationLabel}`,
    `- **Action / Status**: \`${r.actionType || "unknown"}\` -> \`${r.status || "unknown"}\``,
    `- **Quote / Cluster**: \`${r.quoteId || "N/A"}\` on \`${r.clusterId || "N/A"}\` (${r.gpuHours ?? 0} GPU-hrs)`,
    `- **Settlement Total**: ${formatUsd(r.totalCents)} (cancellation fee: ${formatUsd(r.cancellationFeeCents ?? 0)})`,
    `- **Signer Fingerprint**: \`${r.keyFingerprint || "N/A"}\``,
    `- **Intent Hash**: \`${r.intentHashSha256 || "N/A"}\``,
  ];

  if (r.auditDigest) {
    markdownLines.push(`- **Private Token Binding (` + "`sly_data`" + ` hash)**: \`${r.auditDigest}\``);
  }

  return {
    version: 1,
    components: [
      {
        id: "verifiable-receipt-info",
        kind: "info",
        title: `Verifiable Receipt ${r.receiptId || ""}`.trim(),
        fields,
      },
      {
        id: "verifiable-receipt-report",
        kind: "report",
        title: "Cryptographic Audit Summary",
        markdown: markdownLines.join("\n"),
      },
    ],
  };
}
