// NordGrid Compute Exchange standalone manual workbench and shared page controller.
// Operates 100% offline with WebCrypto ECDSA P-256 without requiring any LLM API key.

import "../kit/trust-inspector.js";
import {
  NORDGRID_CLUSTERS,
  PRIORITY_TIERS,
  PROVIDER_META,
  defaultStartDate,
  findClusterById,
  formatUsd,
  todayIsoDate,
} from "./catalog.js";
import {
  calculateNordGridQuote,
  getNordGridIdentity,
  issueSignedQuote,
  lockCapacityReservation,
  searchNordGridClusters,
  verifyNordGridEnvelope,
} from "./quote-engine.js";
import { SavedReservations } from "../bridge/saved-reservations.js";

export class NordGridPage {
  constructor() {
    this.latestQuote = null;
    this.identity = null;
    this.reservations = SavedReservations.all();
  }

  reservedMap() {
    const totals = {};
    for (const item of this.reservations) {
      if (item.status !== "reserved") continue;
      totals[item.clusterId] = (totals[item.clusterId] || 0) + Number(item.gpuHours || 0);
    }
    return totals;
  }

  async getProviderState() {
    this.reservations = SavedReservations.all();
    this.identity = this.identity || await getNordGridIdentity();
    const reserved = this.reservedMap();
    return {
      ok: true,
      providerId: PROVIDER_META.providerId,
      providerName: PROVIDER_META.providerName,
      today: todayIsoDate(),
      keyFingerprint: this.identity.keyFingerprint,
      signatureAlg: "ECDSA-P256-SHA256",
      greenCertFeeRate: PROVIDER_META.greenCertFeeRate,
      priorityTiers: PRIORITY_TIERS,
      clusters: NORDGRID_CLUSTERS.map((c) => ({
        ...c,
        complianceTags: [...c.complianceTags],
        remainingGpuHours: Math.max(0, c.availableGpuHours - Number(reserved[c.clusterId] || 0)),
      })),
      latestQuoteId: this.latestQuote?.quoteId || null,
      reservationCount: this.reservations.length,
      peers: PROVIDER_META.peers,
      contactEmail: PROVIDER_META.contactEmail,
    };
  }

  searchClusters(args) {
    this.reservations = SavedReservations.all();
    return searchNordGridClusters(args, this.reservedMap());
  }

  async issueQuote(args) {
    this.reservations = SavedReservations.all();
    this.identity = this.identity || await getNordGridIdentity();
    const res = await issueSignedQuote(args, {
      identity: this.identity,
      reservedByCluster: this.reservedMap(),
    });
    if (res.ok) {
      this.latestQuote = res.signedQuote;
      this.renderQuoteOutput();
      this.syncLockFormFromQuote(res.signedQuote);
    }
    return res;
  }

  async lockReservation(args) {
    this.reservations = SavedReservations.all();
    this.identity = this.identity || await getNordGridIdentity();
    const res = await lockCapacityReservation(args, {
      identity: this.identity,
      reservedByCluster: this.reservedMap(),
    });
    if (res.ok) {
      this.reservations = SavedReservations.save(res.receipt, {
        startDate: args.startDate,
        priorityTier: args.priorityTier,
      });
      this.renderClusters();
      this.renderReservations(res.receipt);
    }
    return res;
  }

  describeLockPreview(args) {
    const calc = calculateNordGridQuote(args, this.reservedMap());
    const details = {
      "Quote ID": args.quoteId || "(unspecified)",
      "Cluster": args.clusterId || "(unspecified)",
      "GPU-Hours": String(args.gpuHours ?? ""),
      "Start Date": args.startDate || "",
      "Priority Tier": args.priorityTier || "",
      "Expected Total": `${formatUsd(args.expectedTotalCents)} (${args.expectedTotalCents} cents)`,
      "Buyer Org": args.buyerOrg || "",
      "Buyer Email": args.buyerEmail || "",
    };
    if (calc.ok) {
      details["Deterministic Total"] = `${formatUsd(calc.totalCents)} (${calc.totalCents} cents)`;
      details["Carbon Footprint"] = `${calc.totalCarbonKg} kg CO2e (${calc.cluster.carbonGPerKwh} gCO2e/kWh)`;
      details["Release Fee"] = formatUsd(calc.cancellationFeeCents);
      if (calc.totalCents !== args.expectedTotalCents) {
        details["Price Drift Warning"] = `Mismatch (${args.expectedTotalCents} vs ${calc.totalCents} cents) — execution will refuse lock.`;
      }
    } else {
      details["Validation Note"] = calc.reason;
    }
    return details;
  }

  async mount() {
    if (typeof document === "undefined") return;
    this.identity = await getNordGridIdentity();
    const fpEl = document.querySelector("#identity-fingerprint");
    if (fpEl) {
      fpEl.textContent = this.identity.keyFingerprint;
    }

    const startInput = document.querySelector("#quote-startDate");
    if (startInput && !startInput.value) {
      startInput.value = defaultStartDate(3);
    }

    this.populateSelects();
    this.renderClusters();
    this.renderReservations(null);
    this.bindForms();
    await this.issueQuote({
      clusterId: "oslo-hydro-h100",
      gpuHours: 240,
      startDate: startInput?.value || defaultStartDate(3),
      priorityTier: "reserved-sla",
    });
  }

  populateSelects() {
    const clusterSel = document.querySelector("#quote-clusterId");
    const lockClusterSel = document.querySelector("#lock-clusterId");
    for (const sel of [clusterSel, lockClusterSel]) {
      if (!sel) continue;
      sel.replaceChildren();
      for (const c of NORDGRID_CLUSTERS) {
        const opt = document.createElement("option");
        opt.value = c.clusterId;
        opt.textContent = `${c.name} · ${c.gpuModel} · ${c.carbonGPerKwh} gCO2e/kWh (${formatUsd(c.baseUnitRateCents)}/hr)`;
        sel.append(opt);
      }
    }
    const tierSel = document.querySelector("#quote-priorityTier");
    const lockTierSel = document.querySelector("#lock-priorityTier");
    for (const sel of [tierSel, lockTierSel]) {
      if (!sel) continue;
      sel.replaceChildren();
      for (const tier of Object.values(PRIORITY_TIERS)) {
        const opt = document.createElement("option");
        opt.value = tier.id;
        opt.textContent = tier.label;
        sel.append(opt);
      }
      sel.value = "reserved-sla";
    }
  }

  renderClusters() {
    const container = document.querySelector("#cluster-catalog");
    if (!container) return;
    const reserved = this.reservedMap();
    container.replaceChildren();
    for (const c of NORDGRID_CLUSTERS) {
      const remaining = Math.max(0, c.availableGpuHours - Number(reserved[c.clusterId] || 0));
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
      meta.className = "cluster-meta";
      meta.textContent = `${c.gpuModel} · ${c.region} · ${c.energySource}`;

      const metrics = document.createElement("dl");
      metrics.className = "kv-grid";
      const pairs = [
        ["Base Rate", `${formatUsd(c.baseUnitRateCents)} / GPU-hr`],
        ["Available", `${remaining.toLocaleString("en-US")} GPU-hrs`],
        ["SLA Uptime", `${c.slaUptimePct}%`],
        ["Power Draw", `${c.kwhPerGpuHour} kWh / GPU-hr`],
      ];
      for (const [k, v] of pairs) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        metrics.append(dt, dd);
      }

      const tags = document.createElement("div");
      tags.className = "tag-list";
      for (const t of c.complianceTags) {
        const span = document.createElement("span");
        span.className = "tag";
        span.textContent = t;
        tags.append(span);
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = `Select ${c.clusterId}`;
      btn.addEventListener("click", () => {
        const sel = document.querySelector("#quote-clusterId");
        if (sel) sel.value = c.clusterId;
        document.querySelector("#quote-workbench")?.scrollIntoView({ behavior: "smooth" });
      });

      card.append(head, meta, metrics, tags, btn);
      container.append(card);
    }
  }

  renderQuoteOutput() {
    const summaryEl = document.querySelector("#quote-summary");
    const jsonEl = document.querySelector("#quote-json");
    if (!summaryEl || !jsonEl || !this.latestQuote) return;
    const q = this.latestQuote;
    summaryEl.replaceChildren();
    const rows = [
      ["Quote ID", q.quoteId],
      ["Cluster", `${q.clusterId} (${q.gpuModel}, ${q.region})`],
      ["Subtotal", formatUsd(q.subtotalCents)],
      ["RE100 Cert Fee", formatUsd(q.greenCertFeeCents)],
      ["Total", `${formatUsd(q.totalCents)} (${q.totalCents} cents)`],
      ["Total Carbon", `${q.totalCarbonKg} kg CO2e (${q.carbonGPerKwh} gCO2e/kWh)`],
      ["Intent SHA-256", q.intentHashSha256],
      ["Key Fingerprint", q.keyFingerprint],
      ["Expires (UTC)", q.expiresAt],
    ];
    for (const [k, v] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      summaryEl.append(dt, dd);
    }
    jsonEl.textContent = JSON.stringify(q, null, 2);
  }

  syncLockFormFromQuote(q) {
    const setVal = (id, val) => {
      const el = document.querySelector(id);
      if (el) el.value = String(val);
    };
    setVal("#lock-quoteId", q.quoteId);
    setVal("#lock-clusterId", q.clusterId);
    setVal("#lock-gpuHours", q.gpuHours);
    setVal("#lock-startDate", q.startDate);
    setVal("#lock-priorityTier", q.priorityTier);
    setVal("#lock-expectedTotalCents", q.totalCents);
  }

  renderReservations(latestReceipt) {
    const listEl = document.querySelector("#reservation-list");
    if (listEl) {
      listEl.replaceChildren();
      if (!this.reservations.length) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "No capacity reservations locked yet in this browser origin.";
        listEl.append(empty);
      } else {
        for (const r of this.reservations) {
          const item = document.createElement("article");
          item.className = "receipt-item";
          const title = document.createElement("strong");
          title.textContent = `${r.receiptId} · ${r.clusterId} · ${r.gpuHours} GPU-hrs · ${formatUsd(r.totalCents)}`;
          const sub = document.createElement("p");
          sub.className = "muted";
          sub.textContent = `Quote ${r.quoteId} · Org: ${r.buyerOrg} · Carbon: ${r.totalCarbonKg} kg CO2e · Key ${r.keyFingerprint}`;
          item.append(title, sub);
          listEl.append(item);
        }
      }
    }
    const receiptPre = document.querySelector("#latest-receipt-json");
    if (receiptPre && latestReceipt) {
      receiptPre.textContent = JSON.stringify(latestReceipt, null, 2);
    }
  }

  bindForms() {
    const quoteForm = document.querySelector("#quote-form");
    const quoteMsg = document.querySelector("#quote-status");
    quoteForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const args = {
        clusterId: document.querySelector("#quote-clusterId").value,
        gpuHours: Number.parseInt(document.querySelector("#quote-gpuHours").value, 10),
        startDate: document.querySelector("#quote-startDate").value,
        priorityTier: document.querySelector("#quote-priorityTier").value,
      };
      const res = await this.issueQuote(args);
      if (quoteMsg) {
        quoteMsg.textContent = res.ok
          ? `Signed quote ${res.signedQuote.quoteId} issued with ECDSA P-256.`
          : `Refused: ${res.reason}`;
      }
    });

    const verifyBtn = document.querySelector("#verify-quote-btn");
    verifyBtn?.addEventListener("click", async () => {
      if (!this.latestQuote || !quoteMsg) return;
      const check = await verifyNordGridEnvelope(this.latestQuote);
      quoteMsg.textContent = check.valid
        ? `Offline WebCrypto verification PASSED for ${this.latestQuote.quoteId}.`
        : "Offline WebCrypto verification FAILED.";
    });

    const copyBtn = document.querySelector("#copy-quote-btn");
    copyBtn?.addEventListener("click", async () => {
      if (!this.latestQuote || !quoteMsg) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(this.latestQuote, null, 2));
        quoteMsg.textContent = `Copied signed quote ${this.latestQuote.quoteId} JSON to clipboard.`;
      } catch {
        quoteMsg.textContent = "Clipboard unavailable; copy directly from the JSON pane below.";
      }
    });

    const lockForm = document.querySelector("#lock-form");
    const lockMsg = document.querySelector("#lock-status");
    lockForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const args = {
        quoteId: document.querySelector("#lock-quoteId").value.trim(),
        clusterId: document.querySelector("#lock-clusterId").value,
        gpuHours: Number.parseInt(document.querySelector("#lock-gpuHours").value, 10),
        startDate: document.querySelector("#lock-startDate").value,
        priorityTier: document.querySelector("#lock-priorityTier").value,
        expectedTotalCents: Number.parseInt(document.querySelector("#lock-expectedTotalCents").value, 10),
        buyerOrg: document.querySelector("#lock-buyerOrg").value.trim(),
        buyerEmail: document.querySelector("#lock-buyerEmail").value.trim(),
      };
      const res = await this.lockReservation(args);
      if (lockMsg) {
        lockMsg.textContent = res.ok
          ? `Reservation locked: ${res.receipt.receiptId} (signed by ${res.receipt.keyFingerprint}).`
          : `Refused: ${res.reason}`;
      }
    });
  }
}

export const App = {
  page: new NordGridPage(),
};

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => App.page.mount(), { once: true });
  } else {
    App.page.mount();
  }
}
