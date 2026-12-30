// Cross-origin capacity reservation window opened on NordGrid Compute Exchange's own origin.
// Collects buyerOrg and buyerEmail directly from the visitor, verifies price drift, signs an
// ECDSA P-256 NGR- receipt, and returns nordgrid_reservation_token strictly via sly_data.

import { CLUSTER_IDS, findClusterById, formatUsd } from "../js/catalog.js";
import { calculateNordGridQuote, lockCapacityReservation } from "../js/quote-engine.js";
import { SavedReservations } from "./saved-reservations.js";

export class ReserveWindow {
  static CALLERS = ["https://andrewyghub.github.io"];

  static STYLE = `
.reserve-window { background: #f3f7f8; color: #0e1f24; font-family: system-ui, -apple-system, sans-serif; margin: 0; }
.reserve-window header { display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; background: #0b3d42; color: #f1fbfa; }
.reserve-window main { max-width: 640px; margin: 0 auto; padding: 20px; }
.reserve-window .panel { background: #ffffff; border: 1px solid #cbd8dc; border-radius: 10px; padding: 18px; margin-top: 16px; }
.reserve-window dl { display: grid; grid-template-columns: minmax(0, 180px) minmax(0, 1fr); gap: 8px 14px; margin: 12px 0 0; }
.reserve-window dt { font-weight: 600; color: #355057; min-width: 0; }
.reserve-window dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.reserve-window label { display: block; font-weight: 600; margin-top: 12px; }
.reserve-window input { width: 100%; box-sizing: border-box; padding: 9px 11px; margin-top: 4px; border: 1px solid #9ab4bc; border-radius: 6px; font-size: 1rem; }
.reserve-window .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.reserve-window button { padding: 10px 16px; border-radius: 6px; border: 1px solid #0d5c63; background: #0d5c63; color: #ffffff; font-weight: 600; cursor: pointer; }
.reserve-window button.secondary { background: #ffffff; color: #0d5c63; }
.reserve-window .error { color: #a12020; font-size: 0.92rem; margin-top: 8px; }
.reserve-window .code { font-family: ui-monospace, monospace; font-size: 1.25rem; font-weight: 700; color: #0b3d42; }
`;

  static definition() {
    return {
      name: "lock_capacity_reservation",
      description: "Lock a NordGrid zero-carbon GPU capacity reservation in NordGrid's own confirmation window. Checks price drift against expectedTotalCents, lets the visitor type buyerOrg and buyerEmail directly on NordGrid, signs an ECDSA P-256 NGR- receipt, and writes nordgrid_reservation_token to private sly_data. Never ask for buyerOrg or buyerEmail in the calling chat.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: ReserveWindow.CALLERS,
      confirmsInWindow: true,
      slyData: {
        writes: ["nordgrid_reservation_token"],
      },
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: [
          "quoteId",
          "clusterId",
          "gpuHours",
          "startDate",
          "priorityTier",
          "expectedTotalCents",
        ],
        properties: {
          quoteId: {
            type: "string",
            minLength: 3,
            maxLength: 32,
            description: "Signed quote ID from issue_signed_quote (NGQ-...).",
          },
          clusterId: {
            type: "string",
            enum: [...CLUSTER_IDS],
            description: "NordGrid cluster ID.",
          },
          gpuHours: {
            type: "integer",
            minimum: 10,
            maximum: 100000,
            description: "GPU-hours to reserve.",
          },
          startDate: {
            type: "string",
            format: "date",
            description: "Reservation start date in YYYY-MM-DD format.",
          },
          priorityTier: {
            type: "string",
            enum: ["spot-flex", "reserved-sla", "dedicated-burst"],
            description: "Priority scheduling tier.",
          },
          expectedTotalCents: {
            type: "integer",
            minimum: 1,
            maximum: 100000000,
            description: "Total price in USD cents agreed by the buyer for price-drift verification.",
          },
        },
      },
      execute: ReserveWindow.run,
    };
  }

  static run(args, context) {
    const reservedByCluster = SavedReservations.reservedHoursByCluster();
    const calc = calculateNordGridQuote(args, reservedByCluster);
    if (!calc.ok) {
      return calc;
    }
    if (calc.totalCents !== args.expectedTotalCents) {
      return {
        ok: false,
        reason: `Price drift detected before opening confirmation: expected ${args.expectedTotalCents} cents, current total is ${calc.totalCents} cents.`,
      };
    }
    const state = {
      args,
      calc,
      reservedByCluster,
      caller: ReserveWindow.hostOf(context?.callerOrigin),
      done: false,
    };
    return new Promise((resolve) => ReserveWindow.render(state, resolve));
  }

  static render(state, resolve) {
    state.resolve = resolve;
    document.title = "Confirm Capacity Reservation · NordGrid Compute Exchange";
    const style = document.createElement("style");
    style.textContent = ReserveWindow.STYLE;
    document.head.append(style);
    document.body.className = "reserve-window";

    const header = document.createElement("header");
    const brand = document.createElement("strong");
    brand.textContent = "NordGrid Compute Exchange";
    const tag = document.createElement("span");
    tag.textContent = "Origin-isolated capacity lock";
    header.append(brand, tag);

    const main = document.createElement("main");
    const intro = document.createElement("section");
    intro.className = "panel";
    const h1 = document.createElement("h1");
    h1.textContent = "Confirm zero-carbon capacity reservation";
    const lead = document.createElement("p");
    lead.textContent = `Requested by ${state.caller}. Review the cluster, price, and carbon footprint below. Your organization name and email stay on NordGrid; only the private reservation token returns via sly_data.`;
    intro.append(h1, lead);

    const cluster = findClusterById(state.args.clusterId);
    const summaryPanel = document.createElement("section");
    summaryPanel.className = "panel";
    const dl = document.createElement("dl");
    const rows = [
      ["Quote ID", state.args.quoteId],
      ["Cluster", `${cluster.name} (${cluster.gpuModel}, ${cluster.region})`],
      ["Schedule", `${state.args.gpuHours} GPU-hours · starts ${state.args.startDate} (${state.args.priorityTier})`],
      ["Total Price", `${formatUsd(state.calc.totalCents)} (${state.calc.totalCents} cents, incl. RE100 cert fee)`],
      ["Carbon Footprint", `${state.calc.totalCarbonKg} kg CO2e (${cluster.carbonGPerKwh} gCO2e/kWh)`],
      ["Release Fee", `${formatUsd(state.calc.cancellationFeeCents)} if cancelled after lock`],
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
    orgLabel.htmlFor = "ng-buyer-org";
    orgLabel.textContent = "Buyer organization";
    const orgInput = document.createElement("input");
    orgInput.id = "ng-buyer-org";
    orgInput.name = "buyerOrg";
    orgInput.maxLength = 80;
    orgInput.required = true;
    orgInput.placeholder = "Aurora Climate Labs AB";

    const emailLabel = document.createElement("label");
    emailLabel.htmlFor = "ng-buyer-email";
    emailLabel.textContent = "Buyer notification email";
    const emailInput = document.createElement("input");
    emailInput.id = "ng-buyer-email";
    emailInput.name = "buyerEmail";
    emailInput.type = "email";
    emailInput.maxLength = 120;
    emailInput.required = true;
    emailInput.placeholder = "procurement@aurora-labs.example";

    const err = document.createElement("p");
    err.className = "error";
    err.setAttribute("role", "alert");
    err.hidden = true;

    const actions = document.createElement("div");
    actions.className = "actions";
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "submit";
    confirmBtn.textContent = "Confirm and lock capacity";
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
      const result = await lockCapacityReservation(
        {
          ...state.args,
          buyerOrg: orgInput.value.trim(),
          buyerEmail: emailInput.value.trim(),
        },
        { reservedByCluster: state.reservedByCluster },
      );
      if (!result.ok) {
        err.textContent = result.reason;
        err.hidden = false;
        confirmBtn.disabled = false;
        return;
      }
      SavedReservations.save(result.receipt, {
        startDate: state.args.startDate,
        priorityTier: state.args.priorityTier,
      });
      state.done = true;
      const donePanel = document.createElement("section");
      donePanel.className = "panel";
      const doneTitle = document.createElement("h2");
      doneTitle.textContent = "Capacity reserved and signed";
      const code = document.createElement("p");
      code.className = "code";
      code.textContent = result.receipt.receiptId;
      const note = document.createElement("p");
      note.textContent = `Signed with ECDSA P-256 key ${result.receipt.keyFingerprint}. Your private reservation token has been sealed into sly_data for ${state.caller}.`;
      donePanel.append(doneTitle, code, note);
      main.replaceChildren(donePanel);
      state.resolve({
        ok: true,
        reservationSummary: result.reservationSummary,
        sly_data: {
          nordgrid_reservation_token: result.reservationToken,
        },
      });
    });

    cancelBtn.addEventListener("click", () => {
      if (state.done) return;
      state.done = true;
      const cancelPanel = document.createElement("section");
      cancelPanel.className = "panel";
      const h2 = document.createElement("h2");
      h2.textContent = "Reservation cancelled";
      const p = document.createElement("p");
      p.textContent = "No capacity was locked and no receipt was signed.";
      cancelPanel.append(h2, p);
      main.replaceChildren(cancelPanel);
      state.resolve({
        ok: false,
        reason: "The visitor declined capacity reservation in the NordGrid confirmation window.",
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
