// Cross-origin arbitration escrow confirmation window opened on HeliosGrid EcoAudit's origin.
// Visitor verifies parameters and enters buyerOrg & buyerEmail directly on HeliosGrid;
// returns escrow_receipt_id strictly via private sly_data.

import { formatUsd, openArbitrationEscrow } from "../js/audit-engine.js";
import { SavedEscrows } from "./saved-escrows.js";

export class EscrowWindow {
  static CALLERS = ["https://andrewyghub.github.io"];

  static STYLE = `
.escrow-window { background: #f8f6f1; color: #1d2126; font-family: system-ui, -apple-system, sans-serif; margin: 0; }
.escrow-window header { display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; background: #1d2126; color: #faf4e6; border-bottom: 3px solid #d98a12; }
.escrow-window main { max-width: 640px; margin: 0 auto; padding: 20px; }
.escrow-window .panel { background: #ffffff; border: 1px solid #d7d2c6; border-radius: 10px; padding: 18px; margin-top: 16px; }
.escrow-window dl { display: grid; grid-template-columns: minmax(0, 180px) minmax(0, 1fr); gap: 8px 14px; margin: 12px 0 0; }
.escrow-window dt { font-weight: 600; color: #524b3f; min-width: 0; }
.escrow-window dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.escrow-window label { display: block; font-weight: 600; margin-top: 12px; }
.escrow-window input { width: 100%; box-sizing: border-box; padding: 9px 11px; margin-top: 4px; border: 1px solid #b5ac9a; border-radius: 6px; font-size: 1rem; }
.escrow-window .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.escrow-window button { padding: 10px 16px; border-radius: 6px; border: 1px solid #b87308; background: #b87308; color: #ffffff; font-weight: 600; cursor: pointer; }
.escrow-window button.secondary { background: #ffffff; color: #1d2126; border-color: #6b6457; }
.escrow-window .error { color: #a12020; font-size: 0.92rem; margin-top: 8px; }
.escrow-window .code { font-family: ui-monospace, monospace; font-size: 1.25rem; font-weight: 700; color: #8c5504; }
`;

  static definition() {
    return {
      name: "open_arbitration_escrow",
      description: "Open a verifiable arbitration escrow on HeliosGrid EcoAudit in HeliosGrid's own confirmation window. Visitor enters buyerOrg and buyerEmail directly on HeliosGrid; returns escrowSummary and writes escrow_receipt_id to private sly_data.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: EscrowWindow.CALLERS,
      confirmsInWindow: true,
      slyData: {
        writes: ["escrow_receipt_id"],
      },
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: [
          "quoteId",
          "providerId",
          "clusterId",
          "gpuHours",
          "expectedTotalCents",
          "carbonCapGPerKwh",
          "disputeWindowHours",
        ],
        properties: {
          quoteId: {
            type: "string",
            minLength: 3,
            maxLength: 32,
            description: "Signed quote ID (NGQ-... or HLQ-...).",
          },
          providerId: {
            type: "string",
            enum: ["nordgrid_compute", "helios_ecoaudit", "verimesh_desk"],
            description: "Compute provider ID associated with the quote.",
          },
          clusterId: {
            type: "string",
            minLength: 2,
            maxLength: 48,
            description: "Cluster identifier covered by the escrow.",
          },
          gpuHours: {
            type: "integer",
            minimum: 10,
            maximum: 100000,
            description: "Contracted GPU-hours.",
          },
          expectedTotalCents: {
            type: "integer",
            minimum: 100,
            maximum: 100000000,
            description: "Contract total in USD cents covered by escrow.",
          },
          carbonCapGPerKwh: {
            type: "number",
            minimum: 0,
            maximum: 500,
            description: "Maximum permissible carbon intensity (gCO2e/kWh) enforced by arbitration.",
          },
          disputeWindowHours: {
            type: "integer",
            minimum: 1,
            maximum: 720,
            description: "Dispute window length in hours (1 to 720).",
          },
        },
      },
      execute: EscrowWindow.run,
    };
  }

  static run(args, context) {
    const state = {
      args,
      caller: EscrowWindow.hostOf(context?.callerOrigin),
      done: false,
    };
    return new Promise((resolve) => EscrowWindow.render(state, resolve));
  }

  static render(state, resolve) {
    state.resolve = resolve;
    document.title = "Open Arbitration Escrow · HeliosGrid EcoAudit";
    const style = document.createElement("style");
    style.textContent = EscrowWindow.STYLE;
    document.head.append(style);
    document.body.className = "escrow-window";

    const header = document.createElement("header");
    const brand = document.createElement("strong");
    brand.textContent = "HeliosGrid EcoAudit & Escrow";
    const tag = document.createElement("span");
    tag.textContent = "Origin-isolated escrow confirmation";
    header.append(brand, tag);

    const main = document.createElement("main");
    const intro = document.createElement("section");
    intro.className = "panel";
    const h1 = document.createElement("h1");
    h1.textContent = "Confirm arbitration escrow receipt";
    const lead = document.createElement("p");
    lead.textContent = `Requested by ${state.caller}. Review the escrowed quote terms and enter your organization and email directly on HeliosGrid. Your escrow receipt ID returns privately via sly_data.`;
    intro.append(h1, lead);

    const summaryPanel = document.createElement("section");
    summaryPanel.className = "panel";
    const dl = document.createElement("dl");
    const bondCents = Math.round(state.args.expectedTotalCents * 0.02);
    const rows = [
      ["Quote ID", state.args.quoteId],
      ["Provider / Cluster", `${state.args.providerId} · ${state.args.clusterId}`],
      ["Contract Volume", `${state.args.gpuHours} GPU-hours`],
      ["Escrowed Value", `${formatUsd(state.args.expectedTotalCents)} (${state.args.expectedTotalCents} cents)`],
      ["Arbitration Bond (2%)", formatUsd(bondCents)],
      ["Carbon Ceiling", `${state.args.carbonCapGPerKwh} gCO2e/kWh`],
      ["Dispute Window", `${state.args.disputeWindowHours} hours`],
    ];
    for (const [k, v] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    }
    summaryPanel.append(dl);

    const form = document.createElement("form");
    form.className = "panel";
    form.noValidate = true;

    const orgLabel = document.createElement("label");
    orgLabel.htmlFor = "hl-buyer-org";
    orgLabel.textContent = "Buyer organization";
    const orgInput = document.createElement("input");
    orgInput.id = "hl-buyer-org";
    orgInput.name = "buyerOrg";
    orgInput.maxLength = 80;
    orgInput.required = true;
    orgInput.placeholder = "Aurora Climate Labs AB";

    const emailLabel = document.createElement("label");
    emailLabel.htmlFor = "hl-buyer-email";
    emailLabel.textContent = "Arbitration notice email";
    const emailInput = document.createElement("input");
    emailInput.id = "hl-buyer-email";
    emailInput.name = "buyerEmail";
    emailInput.type = "email";
    emailInput.maxLength = 120;
    emailInput.required = true;
    emailInput.placeholder = "legal@aurora-labs.example";

    const err = document.createElement("p");
    err.className = "error";
    err.setAttribute("role", "alert");
    err.hidden = true;

    const actions = document.createElement("div");
    actions.className = "actions";
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "submit";
    confirmBtn.textContent = "Confirm and open escrow";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "secondary";
    cancelBtn.textContent = "Decline and cancel";
    actions.append(confirmBtn, cancelBtn);

    form.append(orgLabel, orgInput, emailLabel, emailInput, err, actions);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (state.done) return;
      err.hidden = true;
      confirmBtn.disabled = true;
      const res = await openArbitrationEscrow({
        ...state.args,
        buyerOrg: orgInput.value.trim(),
        buyerEmail: emailInput.value.trim(),
      });
      if (!res.ok) {
        err.textContent = res.reason;
        err.hidden = false;
        confirmBtn.disabled = false;
        return;
      }
      SavedEscrows.save(res.receipt);
      state.done = true;
      const donePanel = document.createElement("section");
      donePanel.className = "panel";
      const h2 = document.createElement("h2");
      h2.textContent = "Arbitration escrow signed";
      const code = document.createElement("p");
      code.className = "code";
      code.textContent = res.receipt.receiptId;
      const p = document.createElement("p");
      p.textContent = `Signed by HeliosGrid EcoAudit key ${res.receipt.keyFingerprint}. Private escrow token sealed in sly_data for ${state.caller}.`;
      donePanel.append(h2, code, p);
      main.replaceChildren(donePanel);
      state.resolve({
        ok: true,
        escrowSummary: res.escrowSummary,
        sly_data: {
          escrow_receipt_id: res.escrowToken,
        },
      });
    });

    cancelBtn.addEventListener("click", () => {
      if (state.done) return;
      state.done = true;
      const cancelPanel = document.createElement("section");
      cancelPanel.className = "panel";
      const h2 = document.createElement("h2");
      h2.textContent = "Escrow declined";
      const p = document.createElement("p");
      p.textContent = "No arbitration escrow was opened.";
      cancelPanel.append(h2, p);
      main.replaceChildren(cancelPanel);
      state.resolve({
        ok: false,
        reason: "The visitor declined arbitration escrow in the HeliosGrid confirmation window.",
      });
    });

    main.append(intro, summaryPanel, form);
    document.body.replaceChildren(header, main);
    orgInput.focus();
  }

  static hostOf(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return "partner origin";
    }
  }
}
