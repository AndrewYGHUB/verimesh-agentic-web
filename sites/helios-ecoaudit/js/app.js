// HeliosGrid EcoAudit & Escrow standalone manual workbench and shared page controller.

import "../kit/trust-inspector.js";
import {
  HELIOS_CLUSTERS,
  HELIOS_META,
  HELIOS_PRIORITY_TIERS,
  auditSignedQuote,
  defaultStartDate,
  formatUsd,
  getHeliosIdentity,
  issueSignedQuote,
  openArbitrationEscrow,
  todayIsoDate,
} from "./audit-engine.js";
import { SavedEscrows } from "../bridge/saved-escrows.js";

export class HeliosPage {
  constructor() {
    this.identity = null;
    this.latestQuote = null;
    this.latestAudit = null;
    this.escrows = SavedEscrows.all();
  }

  async getAuditorState() {
    this.escrows = SavedEscrows.all();
    this.identity = this.identity || await getHeliosIdentity();
    return {
      ok: true,
      providerId: HELIOS_META.providerId,
      providerName: HELIOS_META.providerName,
      today: todayIsoDate(),
      keyFingerprint: this.identity.keyFingerprint,
      signatureAlg: "ECDSA-P256-SHA256",
      escrowBondRate: HELIOS_META.escrowBondRate,
      auditStandards: ["ECDSA-P256-SHA256", "ISO-14064-Grid-Intensity", "OAW-Quote-1.0"],
      priorityTiers: HELIOS_PRIORITY_TIERS,
      clusters: HELIOS_CLUSTERS.map((c) => ({ ...c, complianceTags: [...c.complianceTags] })),
      escrowCount: this.escrows.length,
      peers: HELIOS_META.peers,
      contactEmail: HELIOS_META.contactEmail,
    };
  }

  async issueQuote(args) {
    this.identity = this.identity || await getHeliosIdentity();
    const res = await issueSignedQuote(args, { identity: this.identity });
    if (res.ok) {
      this.latestQuote = res.signedQuote;
      this.renderQuoteOutput();
      this.populateAuditTextarea(res.signedQuote);
      this.syncEscrowForm(res.signedQuote);
    }
    return res;
  }

  async auditQuote(args) {
    const res = await auditSignedQuote(args);
    if (res.ok) {
      this.latestAudit = res;
      this.renderAuditOutput(res);
    }
    return res;
  }

  async openEscrow(args) {
    this.identity = this.identity || await getHeliosIdentity();
    const res = await openArbitrationEscrow(args, { identity: this.identity });
    if (res.ok) {
      this.escrows = SavedEscrows.save(res.receipt);
      this.renderEscrows(res.receipt);
    }
    return res;
  }

  describeEscrowPreview(args) {
    const totalCents = Number(args.expectedTotalCents || 0);
    return {
      "Quote ID": args.quoteId || "",
      "Provider": args.providerId || "",
      "Cluster": args.clusterId || "",
      "GPU-Hours": String(args.gpuHours ?? ""),
      "Escrowed Value": `${formatUsd(totalCents)} (${totalCents} cents)`,
      "Arbitration Bond (2%)": formatUsd(Math.round(totalCents * HELIOS_META.escrowBondRate)),
      "Carbon Ceiling": `${args.carbonCapGPerKwh} gCO2e/kWh`,
      "Dispute Window": `${args.disputeWindowHours} hours`,
      "Buyer Org": args.buyerOrg || "",
      "Buyer Email": args.buyerEmail || "",
    };
  }

  async mount() {
    if (typeof document === "undefined") return;
    this.identity = await getHeliosIdentity();
    const fpEl = document.querySelector("#auditor-fingerprint");
    if (fpEl) fpEl.textContent = this.identity.keyFingerprint;

    const startInput = document.querySelector("#helios-startDate");
    if (startInput && !startInput.value) startInput.value = defaultStartDate(3);

    this.populateSelects();
    this.renderClusters();
    this.renderEscrows(null);
    this.bindForms();

    const initial = await this.issueQuote({
      clusterId: "frankfurt-solar-h100",
      gpuHours: 240,
      startDate: startInput?.value || defaultStartDate(3),
      priorityTier: "reserved-sla",
    });
    if (initial.ok) {
      await this.auditQuote({
        signedQuote: initial.signedQuote,
        maxBudgetCents: 100000,
        maxCarbonGPerKwh: 30,
        requiredCompliance: ["EU-GDPR", "ISO-27001"],
      });
    }
  }

  populateSelects() {
    const clusterSel = document.querySelector("#helios-clusterId");
    if (clusterSel) {
      clusterSel.replaceChildren();
      for (const c of HELIOS_CLUSTERS) {
        const opt = document.createElement("option");
        opt.value = c.clusterId;
        opt.textContent = `${c.name} · ${c.gpuModel} · ${c.carbonGPerKwh} gCO2e/kWh (${formatUsd(c.baseUnitRateCents)}/hr)`;
        clusterSel.append(opt);
      }
    }
    const tierSel = document.querySelector("#helios-priorityTier");
    if (tierSel) {
      tierSel.replaceChildren();
      for (const t of Object.values(HELIOS_PRIORITY_TIERS)) {
        const opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = t.label;
        tierSel.append(opt);
      }
      tierSel.value = "reserved-sla";
    }
  }

  renderClusters() {
    const container = document.querySelector("#helios-catalog");
    if (!container) return;
    container.replaceChildren();
    for (const c of HELIOS_CLUSTERS) {
      const card = document.createElement("article");
      card.className = "cluster-card";

      const head = document.createElement("div");
      head.className = "cluster-head";
      const h3 = document.createElement("h3");
      h3.textContent = c.name;
      const badge = document.createElement("span");
      badge.className = "carbon-pill";
      badge.textContent = `${c.carbonGPerKwh} gCO2e/kWh`;
      head.append(h3, badge);

      const meta = document.createElement("p");
      meta.className = "muted";
      meta.textContent = `${c.gpuModel} · ${c.region} · ${c.energySource}`;

      const dl = document.createElement("dl");
      dl.className = "kv-grid";
      for (const [k, v] of [
        ["Base Rate", `${formatUsd(c.baseUnitRateCents)} / GPU-hr`],
        ["Capacity", `${c.availableGpuHours.toLocaleString("en-US")} GPU-hrs`],
        ["SLA Uptime", `${c.slaUptimePct}%`],
      ]) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        dl.append(dt, dd);
      }

      const tags = document.createElement("div");
      tags.className = "tag-list";
      for (const t of c.complianceTags) {
        const span = document.createElement("span");
        span.className = "tag";
        span.textContent = t;
        tags.append(span);
      }
      card.append(head, meta, dl, tags);
      container.append(card);
    }
  }

  renderQuoteOutput() {
    const dl = document.querySelector("#helios-quote-summary");
    const pre = document.querySelector("#helios-quote-json");
    if (!dl || !pre || !this.latestQuote) return;
    const q = this.latestQuote;
    dl.replaceChildren();
    for (const [k, v] of [
      ["Quote ID", q.quoteId],
      ["Cluster", `${q.clusterId} (${q.gpuModel})`],
      ["Total", `${formatUsd(q.totalCents)} (${q.totalCents} cents)`],
      ["Carbon", `${q.totalCarbonKg} kg CO2e (${q.carbonGPerKwh} gCO2e/kWh)`],
      ["Key Fingerprint", q.keyFingerprint],
    ]) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    }
    pre.textContent = JSON.stringify(q, null, 2);
  }

  populateAuditTextarea(quote) {
    const input = document.querySelector("#audit-quote-input");
    if (input) input.value = JSON.stringify(quote, null, 2);
  }

  syncEscrowForm(quote) {
    const setVal = (id, val) => {
      const el = document.querySelector(id);
      if (el) el.value = String(val);
    };
    setVal("#escrow-quoteId", quote.quoteId);
    setVal("#escrow-providerId", quote.providerId);
    setVal("#escrow-clusterId", quote.clusterId);
    setVal("#escrow-gpuHours", quote.gpuHours);
    setVal("#escrow-expectedTotalCents", quote.totalCents);
  }

  renderAuditOutput(report) {
    const box = document.querySelector("#audit-report-box");
    if (!box) return;
    box.className = `audit-result ${report.auditPassed ? "pass" : "reject"}`;
    box.replaceChildren();

    const title = document.createElement("h4");
    title.textContent = `Audit Verdict: ${report.verdict} (${report.quoteId})`;
    const dl = document.createElement("dl");
    dl.className = "kv-grid";
    for (const [k, v] of [
      ["Provider", report.providerId],
      ["ECDSA P-256 Signature", report.signatureValid ? "VALID" : "INVALID"],
      ["Expiry Check", report.notExpired ? "ACTIVE" : "EXPIRED"],
      ["Arithmetic Check", report.arithmeticValid ? "CONSISTENT" : "MISMATCH"],
      ["Policy Compliance", report.policyPassed ? "COMPLIANT" : "VIOLATION"],
      ["Audit Digest", report.auditDigest],
    ]) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    }
    box.append(title, dl);
    if (report.reasons.length) {
      const ul = document.createElement("ul");
      for (const r of report.reasons) {
        const li = document.createElement("li");
        li.textContent = r;
        ul.append(li);
      }
      box.append(ul);
    }
  }

  renderEscrows(latestReceipt) {
    const listEl = document.querySelector("#escrow-list");
    if (listEl) {
      listEl.replaceChildren();
      if (!this.escrows.length) {
        const p = document.createElement("p");
        p.className = "muted";
        p.textContent = "No arbitration escrows opened yet in this browser origin.";
        listEl.append(p);
      } else {
        for (const r of this.escrows) {
          const card = document.createElement("article");
          card.className = "receipt-item";
          const strong = document.createElement("strong");
          strong.textContent = `${r.receiptId} · ${r.providerId}/${r.clusterId} · ${formatUsd(r.totalCents)} (${r.disputeWindowHours}h dispute window)`;
          const sub = document.createElement("p");
          sub.className = "muted";
          sub.textContent = `Quote ${r.quoteId} · Org ${r.buyerOrg} · Digest ${r.auditDigest?.slice(0, 16) || ""}...`;
          card.append(strong, sub);
          listEl.append(card);
        }
      }
    }
    const pre = document.querySelector("#latest-escrow-json");
    if (pre && latestReceipt) {
      pre.textContent = JSON.stringify(latestReceipt, null, 2);
    }
  }

  bindForms() {
    document.querySelector("#helios-quote-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await this.issueQuote({
        clusterId: document.querySelector("#helios-clusterId").value,
        gpuHours: Number.parseInt(document.querySelector("#helios-gpuHours").value, 10),
        startDate: document.querySelector("#helios-startDate").value,
        priorityTier: document.querySelector("#helios-priorityTier").value,
      });
      const msg = document.querySelector("#helios-quote-status");
      if (msg) msg.textContent = res.ok ? `Signed HeliosGrid quote ${res.signedQuote.quoteId}.` : `Refused: ${res.reason}`;
    });

    document.querySelector("#audit-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const status = document.querySelector("#audit-status");
      let parsed;
      try {
        parsed = JSON.parse(document.querySelector("#audit-quote-input").value);
      } catch (err) {
        if (status) status.textContent = `Invalid JSON: ${err.message}`;
        return;
      }
      const reqTags = document.querySelector("#audit-compliance").value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await this.auditQuote({
        signedQuote: parsed,
        maxBudgetCents: Number.parseInt(document.querySelector("#audit-maxBudgetCents").value, 10),
        maxCarbonGPerKwh: Number.parseFloat(document.querySelector("#audit-maxCarbon").value),
        requiredCompliance: reqTags,
      });
      if (status) {
        status.textContent = res.ok
          ? `Audit complete: ${res.verdict}.`
          : `Audit refused: ${res.reason}`;
      }
    });

    document.querySelector("#tamper-test-btn")?.addEventListener("click", async () => {
      const input = document.querySelector("#audit-quote-input");
      if (!input) return;
      try {
        const parsed = JSON.parse(input.value);
        parsed.totalCents = Number(parsed.totalCents || 0) + 1;
        input.value = JSON.stringify(parsed, null, 2);
        await this.auditQuote({
          signedQuote: parsed,
          maxBudgetCents: Number.parseInt(document.querySelector("#audit-maxBudgetCents").value, 10),
          maxCarbonGPerKwh: Number.parseFloat(document.querySelector("#audit-maxCarbon").value),
          requiredCompliance: ["EU-GDPR", "ISO-27001"],
        });
      } catch {
        // Ignore parse failure on empty textarea.
      }
    });

    document.querySelector("#escrow-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await this.openEscrow({
        quoteId: document.querySelector("#escrow-quoteId").value.trim(),
        providerId: document.querySelector("#escrow-providerId").value,
        clusterId: document.querySelector("#escrow-clusterId").value.trim(),
        gpuHours: Number.parseInt(document.querySelector("#escrow-gpuHours").value, 10),
        expectedTotalCents: Number.parseInt(document.querySelector("#escrow-expectedTotalCents").value, 10),
        carbonCapGPerKwh: Number.parseFloat(document.querySelector("#escrow-carbonCap").value),
        disputeWindowHours: Number.parseInt(document.querySelector("#escrow-disputeWindowHours").value, 10),
        buyerOrg: document.querySelector("#escrow-buyerOrg").value.trim(),
        buyerEmail: document.querySelector("#escrow-buyerEmail").value.trim(),
      });
      const msg = document.querySelector("#escrow-status");
      if (msg) {
        msg.textContent = res.ok
          ? `Arbitration escrow opened: ${res.receipt.receiptId}.`
          : `Refused: ${res.reason}`;
      }
    });
  }
}

export const App = {
  page: new HeliosPage(),
};

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => App.page.mount(), { once: true });
  } else {
    App.page.mount();
  }
}
