/**
 * Browser workbench controller for VeriMesh Procurement Desk.
 * Shares a single SettlementLedger instance with site-actions.js and site.js so
 * manual clicks and AI agent tool invocations enforce identical invariants.
 */
import { verifyEnvelope } from "../kit/crypto-receipt.js";
import { DeskData } from "./data.js";
import { SettlementLedger } from "./settlement-ledger.js";

function escapeText(value) {
  return String(value ?? "");
}

export class DeskPage {
  constructor(doc, ledger) {
    this.doc = doc;
    this.ledger = ledger;
    this.boundSignedQuote = null;
    this.lastLookup = null;
    this.latestReceipt = null;
    this.draft = {
      quoteId: "",
      providerId: "nordgrid_compute",
      clusterId: "",
      gpuHours: 400,
      totalCents: 0,
      carbonGPerKwh: 11.4,
    };
    this._started = false;
  }

  static siteStateBase(ledger) {
    return {
      siteName: "VeriMesh Procurement Desk",
      origin: DeskData.SITE_ORIGIN,
      today: DeskData.todayIsoDate(),
      publishedKeyFingerprint: DeskData.PUBLISHED_KEY_FINGERPRINT,
      activeKeyFingerprint: ledger.identity?.keyFingerprint || null,
      partners: structuredClone(DeskData.PARTNERS),
      cancellationPolicy: structuredClone(DeskData.CANCELLATION_POLICY),
      supportedComplianceTags: [...DeskData.COMPLIANCE_TAGS],
      supportedGpuModels: [...DeskData.GPU_MODELS],
      activePolicy: ledger.getActivePolicy(),
      referenceQuotes: ledger.getReferenceQuotes(),
      seedReceiptHint: {
        receiptId: DeskData.SEED_SETTLEMENT_SPEC.receiptId,
        buyerEmail: DeskData.SEED_SETTLEMENT_SPEC.buyerEmail,
      },
    };
  }

  static factsIn(doc) {
    if (!doc) {
      return {
        about: "VeriMesh Procurement Desk: federated zero-carbon GPU compute procurement with WebCrypto ECDSA P-256 receipts.",
        partners: Object.values(DeskData.PARTNERS).map((p) => ({ name: p.name, url: p.url, origin: p.origin })),
        unsupported: "No live wire transfer, no payment card charging, no live cloud GPU dispatch, no in-place settlement edits.",
      };
    }
    const readText = (selector) => {
      const el = doc.querySelector(selector);
      return el ? DeskData.plainText(el.textContent) : "";
    };
    const partnerLinks = [];
    for (const anchor of doc.querySelectorAll("#partners-note a[href], .origin-link[href]")) {
      const href = anchor.href || anchor.getAttribute("href");
      const text = DeskData.plainText(anchor.textContent);
      if (href && !partnerLinks.some((p) => p.href === href)) {
        partnerLinks.push({ text, href });
      }
    }
    return {
      about: readText("#about"),
      demoNote: readText("#demo-note"),
      contact: readText("#contact"),
      partnersNote: readText("#partners-note"),
      limitsNote: readText("#limits-note"),
      partnerLinks,
    };
  }

  async start() {
    if (this._started) return;
    this._started = true;
    await this.ledger.init();
    if (!this.doc) return;

    this._renderIdentity();
    this._renderSampleQueries();
    this._bindPolicyForm();
    this._bindSettlementForm();
    this._bindLookupForm();
    this._bindInspectorListener();
    await this._renderQuotesAndPolicy();
    this._renderLedger();
  }

  _renderIdentity() {
    const el = this.doc.querySelector("#desk-key-fingerprint");
    if (el && this.ledger.identity) {
      el.textContent = `${this.ledger.identity.keyFingerprint} (${this.ledger.identity.alg})`;
    }
  }

  _renderSampleQueries() {
    const container = this.doc.querySelector("#sample-queries");
    if (!container) return;
    container.textContent = "";
    for (const query of DeskData.SAMPLE_QUERIES) {
      const btn = this.doc.createElement("button");
      btn.type = "button";
      btn.className = "sample-chip";
      btn.textContent = query;
      btn.addEventListener("click", () => {
        const input = this.doc.querySelector("#ns-input");
        if (input) {
          input.value = query;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.focus();
          this._announce("Loaded sample query into the AI Desk input.");
        }
      });
      container.append(btn);
    }
  }

  _bindInspectorListener() {
    if (typeof window === "undefined") return;
    window.addEventListener("verimesh:receipt-issued", (event) => {
      const receipt = event?.detail;
      const badge = this.doc?.querySelector("#inspector-event-status");
      if (badge && receipt?.receiptId) {
        badge.textContent = `Auto-verified ${receipt.receiptId} (${receipt.status})`;
      }
    });
  }

  _bindPolicyForm() {
    const form = this.doc.querySelector("#policy-form");
    const resetBtn = this.doc.querySelector("#policy-reset-btn");
    const refreshBtn = this.doc.querySelector("#refresh-quotes-btn");

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      this._syncPolicyFromForm();
      await this._renderQuotesAndPolicy();
      this._announce("Updated buyer policy envelope and re-scored reference quotes.");
    });

    resetBtn?.addEventListener("click", async () => {
      this.ledger.setActivePolicy(DeskData.DEFAULT_POLICY);
      this._writePolicyToForm(this.ledger.getActivePolicy());
      await this._renderQuotesAndPolicy();
      this._announce("Reset buyer policy to defaults.");
    });

    refreshBtn?.addEventListener("click", async () => {
      this._syncPolicyFromForm();
      await this._renderQuotesAndPolicy();
    });
  }

  _syncPolicyFromForm() {
    const maxBudgetUsd = Number(this.doc.querySelector("#policy-maxBudgetUsd")?.value || 2500);
    const maxCarbonGPerKwh = Number(this.doc.querySelector("#policy-maxCarbon")?.value || 30);
    const complianceBoxes = this.doc.querySelectorAll('#policy-compliance-group input[name="compliance"]:checked');
    const requiredCompliance = [...complianceBoxes].map((el) => el.value);
    const regionsRaw = String(this.doc.querySelector("#policy-regions")?.value || "");
    const preferredRegions = regionsRaw.split(",").map((s) => s.trim()).filter((s) => s.length >= 2);
    const requireAuditPass = Boolean(this.doc.querySelector("#policy-requireAudit")?.checked);

    this.ledger.setActivePolicy({
      maxBudgetCents: Math.max(100, Math.round(maxBudgetUsd * 100)),
      maxCarbonGPerKwh: Math.min(500, Math.max(0, maxCarbonGPerKwh)),
      requiredCompliance,
      preferredRegions,
      requireAuditPass,
    });
  }

  _writePolicyToForm(policy) {
    const budgetEl = this.doc.querySelector("#policy-maxBudgetUsd");
    const carbonEl = this.doc.querySelector("#policy-maxCarbon");
    const regionsEl = this.doc.querySelector("#policy-regions");
    const auditEl = this.doc.querySelector("#policy-requireAudit");
    if (budgetEl) budgetEl.value = String((policy.maxBudgetCents / 100).toFixed(0));
    if (carbonEl) carbonEl.value = String(policy.maxCarbonGPerKwh);
    if (regionsEl) regionsEl.value = (policy.preferredRegions || []).join(", ");
    if (auditEl) auditEl.checked = Boolean(policy.requireAuditPass);
    for (const box of this.doc.querySelectorAll('#policy-compliance-group input[name="compliance"]')) {
      box.checked = (policy.requiredCompliance || []).includes(box.value);
    }
  }

  async _renderQuotesAndPolicy() {
    const policy = this.ledger.getActivePolicy();
    const quotes = this.ledger.getReferenceQuotes();
    const evaluation = await this.ledger.evaluatePolicyFit({
      quotes,
      ...policy,
    });

    const summaryEl = this.doc.querySelector("#policy-summary");
    if (summaryEl) {
      summaryEl.className = `status-box ${evaluation.compliantCount > 0 ? "banner-ok" : "banner-warn"}`;
      summaryEl.textContent = `Active Guard: <= ${DeskData.formatUsd(policy.maxBudgetCents)} · <= ${policy.maxCarbonGPerKwh} gCO2e/kWh · Tags [${policy.requiredCompliance.join(", ") || "none"}] · ${evaluation.compliantCount}/${evaluation.evaluatedCount} reference quotes compliant.`;
    }

    const listEl = this.doc.querySelector("#quotes-list");
    if (!listEl) return;
    listEl.textContent = "";

    for (const entry of evaluation.ranked) {
      const q = entry.quote;
      const card = this.doc.createElement("article");
      card.className = `quote-card ${entry.passed ? "policy-pass" : "policy-fail"}`;

      const head = this.doc.createElement("div");
      head.className = "quote-header";
      const titleBox = this.doc.createElement("div");
      const idLine = this.doc.createElement("div");
      idLine.className = "quote-id";
      idLine.textContent = `${q.quoteId} · ${q.region}`;
      const nameEl = this.doc.createElement("h3");
      nameEl.textContent = q.providerName;
      titleBox.append(idLine, nameEl);

      const badge = this.doc.createElement("span");
      badge.className = entry.passed ? "badge-emerald" : "badge-amber";
      badge.textContent = entry.passed ? `PASS · ${entry.paretoScore}/100` : `POLICY FAIL`;
      head.append(titleBox, badge);

      const metrics = this.doc.createElement("div");
      metrics.className = "quote-metrics";
      const metricPairs = [
        ["Total Cost", DeskData.formatUsd(q.totalCents)],
        ["Carbon Intensity", `${q.carbonGPerKwh} gCO2e/kWh`],
        ["Workload", `${q.gpuModel} · ${q.gpuHours}h`],
        ["Total Emissions", `${q.totalCarbonKg} kgCO2e`],
      ];
      for (const [label, value] of metricPairs) {
        const item = this.doc.createElement("div");
        item.className = "metric-item";
        const l = this.doc.createElement("span");
        l.className = "metric-label";
        l.textContent = label;
        const v = this.doc.createElement("span");
        v.className = "metric-value";
        v.textContent = value;
        item.append(l, v);
        metrics.append(item);
      }

      const tags = this.doc.createElement("div");
      tags.className = "tag-row";
      for (const tag of q.complianceTags || []) {
        const pill = this.doc.createElement("span");
        pill.className = "tag-pill";
        pill.textContent = tag;
        tags.append(pill);
      }

      const sig = this.doc.createElement("div");
      sig.className = "sig-meta";
      sig.textContent = `ECDSA P-256 fp: ${q.keyFingerprint.slice(0, 16)}... · Energy: ${q.energySource}`;

      card.append(head, metrics, tags, sig);

      if (entry.violations?.length) {
        const ul = this.doc.createElement("ul");
        ul.className = "quote-violations";
        for (const v of entry.violations) {
          const li = this.doc.createElement("li");
          li.textContent = v.message;
          ul.append(li);
        }
        card.append(ul);
      }

      const actions = this.doc.createElement("div");
      actions.className = "quote-actions";

      const selectBtn = this.doc.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "btn-primary btn-sm";
      selectBtn.textContent = "Select for Settlement";
      selectBtn.addEventListener("click", () => {
        this.prefillSettlementForm({
          quoteId: q.quoteId,
          providerId: q.providerId,
          clusterId: q.clusterId,
          gpuHours: q.gpuHours,
          totalCents: q.totalCents,
          carbonGPerKwh: q.carbonGPerKwh,
        }, q);
        this.doc.querySelector("#settlement")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      const verifyBtn = this.doc.createElement("button");
      verifyBtn.type = "button";
      verifyBtn.className = "btn-ghost btn-sm";
      verifyBtn.textContent = "Verify Signature";
      verifyBtn.addEventListener("click", async () => {
        const res = await verifyEnvelope(q);
        this._showQuoteVerifyBanner(res.ok, res.ok
          ? `VERIFIED ${q.quoteId}: ECDSA P-256 signature & SHA-256 intent hash valid (fp ${res.keyFingerprint.slice(0, 16)}...).`
          : `FAILED ${q.quoteId}: ${res.reason}`);
        this._sendToTrustInspector(q);
      });

      const tamperBtn = this.doc.createElement("button");
      tamperBtn.type = "button";
      tamperBtn.className = "btn-danger btn-sm";
      tamperBtn.textContent = "Simulate +$0.01 Tamper";
      tamperBtn.addEventListener("click", async () => {
        const tampered = structuredClone(q);
        tampered.totalCents += 1;
        const res = await verifyEnvelope(tampered);
        this._showQuoteVerifyBanner(false, `TAMPER REJECTED on ${q.quoteId} (+1 cent to ${DeskData.formatUsd(tampered.totalCents)}): ${res.reason}`);
        this._sendToTrustInspector(tampered);
      });

      actions.append(selectBtn, verifyBtn, tamperBtn);
      card.append(actions);
      listEl.append(card);
    }
  }

  _showQuoteVerifyBanner(ok, message) {
    const banner = this.doc?.querySelector("#quote-verify-banner");
    if (!banner) return;
    banner.hidden = false;
    banner.className = `verify-banner ${ok ? "banner-ok" : "banner-error"}`;
    banner.textContent = message;
  }

  _sendToTrustInspector(envelope) {
    const inspector = this.doc?.querySelector("#verimesh-trust-inspector");
    if (inspector && typeof inspector.loadEnvelope === "function") {
      inspector.loadEnvelope(envelope, { autoVerify: true });
    } else if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("verimesh:quote-issued", { detail: structuredClone(envelope) }));
    }
  }

  _bindSettlementForm() {
    const form = this.doc.querySelector("#settlement-form");
    const clearBtn = this.doc.querySelector("#clear-settlement-btn");

    clearBtn?.addEventListener("click", () => {
      form?.reset();
      this.boundSignedQuote = null;
      this._updateBoundBanner();
      const conf = this.doc.querySelector("#settlement-confirmation");
      if (conf) conf.hidden = true;
    });

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      this._syncPolicyFromForm();
      const args = this._readSettlementForm();
      const check = await this.ledger.checkCommit(args);
      if (!check.ok) {
        this._renderSettlementMessage(false, check.reason);
        return;
      }

      const confirmed = await this._openManualConfirmDialog({
        title: "Sign & commit settlement?",
        sentence: "Confirm the settlement parameters below to write an ECDSA P-256 signed receipt to your browser ledger.",
        confirmLabel: "Sign & commit settlement",
        declineLabel: "Don't commit",
        details: {
          "Quote ID": check.normalized.quoteId,
          "Provider / Cluster": `${check.normalized.providerId} / ${check.normalized.clusterId}`,
          "GPU-Hours": String(check.normalized.gpuHours),
          "Total Amount": DeskData.formatUsd(check.normalized.expectedTotalCents),
          "Carbon Intensity": `${check.normalized.carbonGPerKwh} gCO2e/kWh (${check.totalCarbonKg} kgCO2e)`,
          "Buyer": `${check.normalized.buyerOrg} <${check.normalized.buyerEmail}>`,
          "Cancellation Policy": check.cancellationPreview,
        },
      });
      if (!confirmed) {
        this._renderSettlementMessage(false, "Settlement declined. Ledger state is unchanged.");
        return;
      }

      const result = await this.commitSettlement(args);
      if (!result.ok) {
        this._renderSettlementMessage(false, result.reason);
      }
    });
  }

  _readSettlementForm() {
    const quoteId = String(this.doc.querySelector("#settle-quoteId")?.value || "").trim();
    const providerId = String(this.doc.querySelector("#settle-providerId")?.value || "nordgrid_compute");
    const clusterId = String(this.doc.querySelector("#settle-clusterId")?.value || "").trim();
    const gpuHours = Math.trunc(Number(this.doc.querySelector("#settle-gpuHours")?.value || 0));
    const totalUsd = Number(this.doc.querySelector("#settle-totalUsd")?.value || 0);
    const expectedTotalCents = Math.round(totalUsd * 100);
    const carbonGPerKwh = Number(this.doc.querySelector("#settle-carbon")?.value || 0);
    const buyerOrg = String(this.doc.querySelector("#settle-buyerOrg")?.value || "").trim();
    const buyerEmail = String(this.doc.querySelector("#settle-buyerEmail")?.value || "").trim();

    const args = {
      quoteId,
      providerId,
      clusterId,
      gpuHours,
      expectedTotalCents,
      carbonGPerKwh,
      buyerOrg,
      buyerEmail,
      policySnapshot: this.ledger.getActivePolicy(),
    };
    if (this.boundSignedQuote && this.boundSignedQuote.quoteId === quoteId) {
      args.signedQuote = structuredClone(this.boundSignedQuote);
    }
    return args;
  }

  _updateBoundBanner() {
    const el = this.doc?.querySelector("#bound-quote-status");
    if (!el) return;
    if (this.boundSignedQuote) {
      el.className = "bound-banner banner-ok";
      el.textContent = `Bound ECDSA-signed quote ${this.boundSignedQuote.quoteId} (${DeskData.formatUsd(this.boundSignedQuote.totalCents)}, ${this.boundSignedQuote.carbonGPerKwh} gCO2e/kWh, fp ${this.boundSignedQuote.keyFingerprint.slice(0, 12)}...). Modifying total USD will trigger price-drift rejection.`;
    } else {
      el.className = "bound-banner";
      el.textContent = "No signed quote bound yet. Select a reference quote above or enter settlement parameters below.";
    }
  }

  _renderSettlementMessage(ok, message, receipt = null) {
    const box = this.doc?.querySelector("#settlement-confirmation");
    if (!box) return;
    box.hidden = false;
    box.className = `confirmation-card ${ok ? "banner-ok" : "banner-error"}`;
    box.textContent = "";

    const strong = this.doc.createElement("strong");
    strong.textContent = message;
    box.append(strong);

    if (receipt) {
      const meta = this.doc.createElement("p");
      meta.className = "sig-meta";
      meta.textContent = `Receipt ${receipt.receiptId} · Total ${DeskData.formatUsd(receipt.totalCents)} · fp ${receipt.keyFingerprint} · Audit ${receipt.auditDigest}`;
      const inspectBtn = this.doc.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.className = "btn-ghost btn-sm";
      inspectBtn.textContent = "Open in Trust Inspector";
      inspectBtn.addEventListener("click", () => {
        this._sendToTrustInspector(receipt);
        this.doc.querySelector("#trust-inspector-section")?.scrollIntoView({ behavior: "smooth" });
      });
      box.append(meta, inspectBtn);
    }
    box.focus();
  }

  _bindLookupForm() {
    const form = this.doc.querySelector("#lookup-form");
    const seedBtn = this.doc.querySelector("#load-seed-receipt-btn");

    seedBtn?.addEventListener("click", async () => {
      const idEl = this.doc.querySelector("#lookup-receiptId");
      const emailEl = this.doc.querySelector("#lookup-buyerEmail");
      if (idEl) idEl.value = DeskData.SEED_SETTLEMENT_SPEC.receiptId;
      if (emailEl) emailEl.value = DeskData.SEED_SETTLEMENT_SPEC.buyerEmail;
      await this._handleLookupSubmit();
    });

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      await this._handleLookupSubmit();
    });
  }

  async _handleLookupSubmit() {
    const receiptId = String(this.doc.querySelector("#lookup-receiptId")?.value || "").trim();
    const buyerEmail = String(this.doc.querySelector("#lookup-buyerEmail")?.value || "").trim();
    const result = await this.lookupSettlement(receiptId, buyerEmail);
    this._renderLookupResult(result);
  }

  _renderLookupResult(result) {
    const box = this.doc?.querySelector("#lookup-result");
    if (!box) return;
    box.textContent = "";

    if (!result.ok) {
      box.className = "lookup-card banner-error";
      box.textContent = result.reason;
      return;
    }

    const r = result.receipt;
    box.className = `lookup-card ${r.status === "committed" ? "banner-ok" : "banner-warn"}`;

    const head = this.doc.createElement("div");
    head.className = "ledger-item-top";
    const title = this.doc.createElement("strong");
    title.textContent = `${r.receiptId} · ${r.status.toUpperCase()}`;
    const verBadge = this.doc.createElement("span");
    verBadge.className = result.verification?.ok ? "badge-emerald" : "badge-crimson";
    verBadge.textContent = result.verification?.ok ? "ECDSA VERIFIED" : "SIG INVALID";
    head.append(title, verBadge);

    const details = this.doc.createElement("p");
    details.style.margin = "8px 0";
    details.textContent = `${r.providerId} / ${r.clusterId} · ${r.gpuHours} GPU-hrs · Total ${DeskData.formatUsd(r.totalCents)} · Carbon ${r.carbonGPerKwh} gCO2e/kWh (${r.totalCarbonKg} kgCO2e) · Current revocation fee: ${result.cancellation.feeFormatted} (${result.cancellation.rule}).`;
    box.append(head, details);

    if (result.revocable) {
      const reasonInput = this.doc.createElement("input");
      reasonInput.type = "text";
      reasonInput.maxLength = 300;
      reasonInput.placeholder = "Revocation reason (e.g. Shifting workload to lower-carbon window)";
      reasonInput.value = "Buyer requested schedule adjustment";
      reasonInput.style.marginBottom = "8px";

      const revokeBtn = this.doc.createElement("button");
      revokeBtn.type = "button";
      revokeBtn.className = "btn-danger btn-sm";
      revokeBtn.textContent = `Revoke (${result.cancellation.feeFormatted} fee)`;
      revokeBtn.addEventListener("click", async () => {
        const confirmed = await this._openManualConfirmDialog({
          title: "Revoke committed settlement?",
          sentence: "Revoking signs an irreversible ECDSA P-256 revocation receipt and records the cancellation fee shown.",
          confirmLabel: "Revoke settlement",
          declineLabel: "Keep settlement",
          details: {
            "Receipt ID": r.receiptId,
            "Buyer": `${r.buyerOrg} <${r.buyerEmail}>`,
            "Original Total": DeskData.formatUsd(r.totalCents),
            "Cancellation Fee": `${result.cancellation.feeFormatted} (${result.cancellation.rule})`,
            "Reason": reasonInput.value.trim() || "Buyer requested revocation",
          },
        });
        if (!confirmed) return;
        const rev = await this.revokeSettlement({
          receiptId: r.receiptId,
          buyerEmail: r.buyerEmail,
          expectedFeeCents: result.cancellation.feeCents,
          reason: reasonInput.value.trim() || "Buyer requested revocation",
        });
        if (rev.ok) {
          const refreshed = await this.lookupSettlement(r.receiptId, r.buyerEmail);
          this._renderLookupResult(refreshed);
        } else {
          box.className = "lookup-card banner-error";
          box.textContent = rev.reason;
        }
      });
      box.append(reasonInput, revokeBtn);
    } else if (r.revokeReason) {
      const note = this.doc.createElement("p");
      note.className = "sig-meta";
      note.textContent = `Revoked fee: ${DeskData.formatUsd(r.cancellationFeeCents)} · Reason: ${r.revokeReason}`;
      box.append(note);
    }
  }

  _renderLedger() {
    const listEl = this.doc?.querySelector("#ledger-list");
    const countEl = this.doc?.querySelector("#ledger-count");
    if (!listEl) return;
    const receipts = this.ledger.listReceipts();
    if (countEl) {
      countEl.textContent = `${receipts.length} receipt${receipts.length === 1 ? "" : "s"}`;
    }
    listEl.textContent = "";

    for (const r of receipts) {
      const item = this.doc.createElement("div");
      item.className = "ledger-item";

      const top = this.doc.createElement("div");
      top.className = "ledger-item-top";
      const code = this.doc.createElement("code");
      code.textContent = `${r.receiptId} (${r.quoteId})`;
      const badge = this.doc.createElement("span");
      badge.className = r.status === "committed" ? "badge-emerald" : "badge-amber";
      badge.textContent = r.status;
      top.append(code, badge);

      const kv = this.doc.createElement("div");
      kv.className = "ledger-kv";
      const fields = [
        `Cluster: ${r.clusterId}`,
        `Total: ${DeskData.formatUsd(r.totalCents)}`,
        `Buyer: ${r.buyerEmail}`,
        `Carbon: ${r.carbonGPerKwh} gCO2e/kWh`,
      ];
      for (const text of fields) {
        const span = this.doc.createElement("span");
        span.textContent = text;
        kv.append(span);
      }

      const row = this.doc.createElement("div");
      row.className = "btn-row";
      const inspectBtn = this.doc.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.className = "btn-ghost btn-sm";
      inspectBtn.textContent = "Inspect ECDSA";
      inspectBtn.addEventListener("click", () => {
        this._sendToTrustInspector(r);
        this.doc.querySelector("#trust-inspector-section")?.scrollIntoView({ behavior: "smooth" });
      });

      const lookupBtn = this.doc.createElement("button");
      lookupBtn.type = "button";
      lookupBtn.className = "btn-ghost btn-sm";
      lookupBtn.textContent = "Lookup";
      lookupBtn.addEventListener("click", async () => {
        const idEl = this.doc.querySelector("#lookup-receiptId");
        const emailEl = this.doc.querySelector("#lookup-buyerEmail");
        if (idEl) idEl.value = r.receiptId;
        if (emailEl) emailEl.value = r.buyerEmail;
        await this._handleLookupSubmit();
      });

      row.append(inspectBtn, lookupBtn);
      item.append(top, kv, row);
      listEl.append(item);
    }
  }

  _openManualConfirmDialog({ title, sentence, confirmLabel, declineLabel, details }) {
    if (!this.doc || typeof HTMLDialogElement === "undefined") {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const dialog = this.doc.createElement("dialog");
      dialog.className = "assistant-review";
      const h2 = this.doc.createElement("h2");
      h2.textContent = title;
      h2.tabIndex = -1;
      const p = this.doc.createElement("p");
      p.textContent = sentence;
      const dl = this.doc.createElement("dl");
      for (const [k, v] of Object.entries(details || {})) {
        const dt = this.doc.createElement("dt");
        dt.textContent = k;
        const dd = this.doc.createElement("dd");
        dd.textContent = escapeText(v);
        dl.append(dt, dd);
      }
      const confirmBtn = this.doc.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.textContent = confirmLabel;
      confirmBtn.addEventListener("click", () => dialog.close("confirm"));
      const declineBtn = this.doc.createElement("button");
      declineBtn.type = "button";
      declineBtn.textContent = declineLabel;
      declineBtn.addEventListener("click", () => dialog.close("decline"));
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve(dialog.returnValue === "confirm");
      });
      dialog.append(h2, p, dl, confirmBtn, declineBtn);
      this.doc.body.append(dialog);
      dialog.showModal();
    });
  }

  _announce(message) {
    const live = this.doc?.querySelector("#status-live");
    if (live) live.textContent = message;
  }

  /* ---- Public operations shared with site-actions.js & site.js ---- */

  async readState() {
    await this.ledger.init();
    return {
      ...DeskPage.siteStateBase(this.ledger),
      pageFacts: DeskPage.factsIn(this.doc),
      settlementFormDraft: structuredClone(this.draft),
      latestReceiptId: this.latestReceipt?.receiptId || null,
      ledgerSummary: this.ledger.listReceipts().map((r) => ({
        receiptId: r.receiptId,
        quoteId: r.quoteId,
        providerId: r.providerId,
        clusterId: r.clusterId,
        status: r.status,
        totalCents: r.totalCents,
        carbonGPerKwh: r.carbonGPerKwh,
        issuedAt: r.issuedAt,
      })),
    };
  }

  async evaluatePolicyFit(args) {
    return this.ledger.evaluatePolicyFit(args);
  }

  async buildComparisonView(args) {
    return this.ledger.buildComparisonView(args);
  }

  async prefillSettlementForm(args, explicitSignedQuote = null) {
    await this.ledger.init();
    const quoteId = String(args.quoteId || "").trim();
    const providerId = String(args.providerId || "").trim();
    const clusterId = String(args.clusterId || "").trim();
    const gpuHours = Number(args.gpuHours);
    const totalCents = Number(args.totalCents);
    const carbonGPerKwh = Number(args.carbonGPerKwh);

    if (!quoteId || !DeskData.SETTLEMENT_PROVIDERS.includes(providerId) || !clusterId) {
      return { ok: false, reason: "Invalid quoteId, providerId, or clusterId for form prefill." };
    }
    if (!Number.isInteger(gpuHours) || gpuHours < 10 || !Number.isInteger(totalCents) || totalCents < 1) {
      return { ok: false, reason: "gpuHours (>=10) and totalCents (>=1) must be valid integers." };
    }

    this.draft = { quoteId, providerId, clusterId, gpuHours, totalCents, carbonGPerKwh };
    this.boundSignedQuote = explicitSignedQuote || this.ledger.findReferenceQuote(quoteId);

    if (this.doc) {
      const setVal = (sel, val) => {
        const el = this.doc.querySelector(sel);
        if (el) el.value = String(val);
      };
      setVal("#settle-quoteId", quoteId);
      setVal("#settle-providerId", providerId);
      setVal("#settle-clusterId", clusterId);
      setVal("#settle-gpuHours", gpuHours);
      setVal("#settle-totalUsd", (totalCents / 100).toFixed(2));
      setVal("#settle-carbon", carbonGPerKwh);
      this._updateBoundBanner();
      this._announce(`Prefilled settlement form with ${quoteId} (${DeskData.formatUsd(totalCents)}).`);
    }

    return {
      ok: true,
      draft: structuredClone(this.draft),
      signedQuoteBound: Boolean(this.boundSignedQuote),
      totalFormatted: DeskData.formatUsd(totalCents),
    };
  }

  async lookupSettlement(receiptId, buyerEmail) {
    const res = await this.ledger.lookupSettlement(receiptId, buyerEmail);
    this.lastLookup = res.ok ? res : null;
    return res;
  }

  async checkCommit(args, context) {
    return this.ledger.checkCommit(args, context);
  }

  async commitSettlement(args, context) {
    const res = await this.ledger.commitSettlement(args, context);
    if (res.ok) {
      this.latestReceipt = res.receipt;
      if (this.doc) {
        this._renderSettlementMessage(
          true,
          `Committed & signed receipt ${res.receipt.receiptId} (${DeskData.formatUsd(res.receipt.totalCents)}).`,
          res.receipt,
        );
        this._renderLedger();
      }
    }
    return res;
  }

  async checkRevoke(args) {
    return this.ledger.checkRevoke(args);
  }

  async revokeSettlement(args) {
    const res = await this.ledger.revokeSettlement(args);
    if (res.ok) {
      this.latestReceipt = res.receipt;
      if (this.doc) {
        this._renderLedger();
      }
    }
    return res;
  }
}

export class App {
  static page = null;

  static start(doc) {
    const page = new DeskPage(doc, new SettlementLedger());
    page.start();
    return page;
  }

  static getPage() {
    if (!App.page) {
      App.page = new DeskPage(typeof document !== "undefined" ? document : null, new SettlementLedger());
    }
    return App.page;
  }
}

if (typeof document !== "undefined") {
  App.page = App.start(document);
}
