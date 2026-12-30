/**
 * Read-only cross-origin bridge actions exposed strictly to verified partner origins
 * (Origin 2 NordGrid and Origin 3 HeliosGrid) via bridge/action-bridge.html.
 * Shares exact inputSchema and deterministic business modules with site-actions.js.
 */
import { DeskData } from "../js/data.js";
import { DeskPage } from "../js/app.js";
import { PoliciesReader } from "../js/policies-reader.js";
import { SettlementLedger } from "../js/settlement-ledger.js";

async function toTrustedHtml(html) {
  try {
    const mod = await import("../runtime/trusted-types.js");
    if (typeof mod.trustedHtml === "function") {
      return mod.trustedHtml(html);
    }
  } catch {
    // Fallback when running unit tests outside a built runtime folder.
  }
  return html;
}

class BridgeActions {
  static CALLERS = [
    "http://localhost:8081",
    "http://[::1]:8083",
  ];

  static PAGE = new URL("../index.html", import.meta.url).href;

  static registerActions(actions) {
    const shared = DeskData.sharedInputSchemas();

    actions.register({
      name: "get_desk_state",
      description: "Read VeriMesh Procurement Desk defaults, active policy criteria, reference signed quotes, cancellation policy, partner exchange links, and public desk facts.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: shared.get_desk_state,
      execute: () => BridgeActions.readState(),
    });

    actions.register({
      name: "get_governance_policies",
      description: "Read VeriMesh Procurement Desk governance policies covering buyer policy envelopes, carbon intensity accounting, deterministic tiered cancellation fees, ECDSA verification, and sly_data privacy.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: shared.get_governance_policies,
      execute: () => PoliciesReader.read(),
    });

    actions.register({
      name: "evaluate_policy_fit",
      description: "Verify ECDSA P-256 signatures on candidate quotes and evaluate/rank them against buyer budget cap, carbon cap (gCO2e/kWh), required compliance tags, preferred regions, and audit pass requirement.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: shared.evaluate_policy_fit,
      execute: (args) => BridgeActions.evaluatePolicyFit(args),
    });
  }

  static async readState() {
    const ledger = new SettlementLedger();
    await ledger.init();
    let pageFacts = DeskPage.factsIn(null);
    if (typeof DOMParser !== "undefined" && typeof fetch === "function") {
      try {
        const doc = await BridgeActions.readPage(BridgeActions.PAGE);
        pageFacts = DeskPage.factsIn(doc);
      } catch {
        // Retain static pageFacts fallback if bridge frame cannot fetch index.html.
      }
    }
    return {
      ...DeskPage.siteStateBase(ledger),
      pageFacts,
    };
  }

  static async evaluatePolicyFit(args) {
    const ledger = new SettlementLedger();
    await ledger.init();
    return ledger.evaluatePolicyFit(args);
  }

  static async readPage(url) {
    if (typeof DOMParser === "undefined") {
      throw new Error("Reading the site's page requires a browser DOMParser.");
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`The desk page answered HTTP ${response.status}.`);
    }
    const html = await toTrustedHtml(await response.text());
    const doc = new DOMParser().parseFromString(html, "text/html");
    const base = doc.createElement("base");
    base.href = url;
    doc.head.prepend(base);
    return doc;
  }
}

export const registerActions = BridgeActions.registerActions;
