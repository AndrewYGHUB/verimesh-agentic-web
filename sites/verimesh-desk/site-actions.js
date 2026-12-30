/**
 * Registers all 8 local-only website actions for VeriMesh Procurement Desk.
 * Every action delegates directly to the shared deterministic DeskPage / SettlementLedger
 * and PoliciesReader modules, ensuring zero divergence between UI and agent calls.
 */
import { App } from "./js/app.js";
import { DeskData } from "./js/data.js";
import { PoliciesReader } from "./js/policies-reader.js";

class SiteActions {
  static registerActions(actions) {
    const shared = DeskData.sharedInputSchemas();

    actions.register({
      name: "get_desk_state",
      description: "Read today's date, active buyer policy defaults, pre-signed reference cluster quotes, partner exchange links, cancellation policy, on-page settlement form draft, and summary of browser ledger receipts.",
      effect: "read",
      availability: "local-only",
      inputSchema: shared.get_desk_state,
      execute: () => App.getPage().readState(),
    });

    actions.register({
      name: "get_governance_policies",
      description: "Read the VeriMesh Governance Policies page covering buyer policy envelopes, carbon intensity accounting, deterministic tiered cancellation fees (0% <=24h, 10% >24h), ECDSA verification, sly_data privacy, and arbitration limits.",
      effect: "read",
      availability: "local-only",
      inputSchema: shared.get_governance_policies,
      execute: () => PoliciesReader.read(),
    });

    actions.register({
      name: "evaluate_policy_fit",
      description: "Verify ECDSA P-256 signatures on candidate quotes and evaluate/rank them against buyer budget cap, carbon cap (gCO2e/kWh), required compliance tags, preferred regions, and audit pass requirement.",
      effect: "read",
      availability: "local-only",
      inputSchema: shared.evaluate_policy_fit,
      execute: (args) => App.getPage().evaluatePolicyFit(args),
    });

    actions.register({
      name: "build_comparison_view",
      description: "Build a validated CRUSE v1 multi-component presentation (cost vs. carbon bar chart, quote breakdown table, and candidate choice selector) from verified cluster quotes.",
      effect: "read",
      availability: "local-only",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["quotes"],
        properties: {
          quotes: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: DeskData.quoteInputSchema(false),
            description: "Candidate or signed compute quotes to compare.",
          },
        },
      },
      execute: (args) => App.getPage().buildComparisonView(args),
    });

    actions.register({
      name: "prefill_settlement_form",
      description: "Populate the on-page settlement workbench form with a chosen quote's parameters (reversible write; does not commit or sign a receipt). Call only when the visitor asks to fill the settlement form.",
      effect: "write",
      availability: "local-only",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["quoteId", "providerId", "clusterId", "gpuHours", "totalCents", "carbonGPerKwh"],
        properties: {
          quoteId: { type: "string", minLength: 3, maxLength: 32, description: "Quote identifier." },
          providerId: { type: "string", enum: [...DeskData.SETTLEMENT_PROVIDERS], description: "Provider identifier." },
          clusterId: { type: "string", minLength: 2, maxLength: 48, description: "Compute cluster identifier." },
          gpuHours: { type: "integer", minimum: 10, maximum: 100000, description: "Requested GPU-hours." },
          totalCents: { type: "integer", minimum: 1, maximum: 100000000, description: "Quoted total in USD cents." },
          carbonGPerKwh: { type: "number", minimum: 0, maximum: 500, description: "Marginal carbon intensity in gCO2e/kWh." },
        },
      },
      execute: (args) => App.getPage().prefillSettlementForm(args),
    });

    actions.register({
      name: "lookup_settlement",
      description: "Look up a settlement receipt by receiptId and buyerEmail, verify its ECDSA signature, and compute the current deterministic cancellation fee (cancellation.feeCents). Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["receiptId", "buyerEmail"],
        properties: {
          receiptId: { type: "string", minLength: 3, maxLength: 24, description: "Settlement receipt ID, e.g. VMR-SEED01." },
          buyerEmail: { type: "string", format: "email", maxLength: 120, description: "Buyer email on the settlement receipt." },
        },
      },
      execute: (args) => App.getPage().lookupSettlement(args.receiptId, args.buyerEmail),
    });

    actions.register({
      name: "commit_settlement",
      description: "Commit a compute settlement and sign an offline-verifiable ECDSA P-256 receipt. If signedQuote is supplied, verifies its cryptographic signature and checks price drift and policySnapshot before committing. Reads private sly_data tokens solely to compute SHA-256 auditDigest. Browser asks visitor to confirm first.",
      effect: "irreversible",
      availability: "local-only",
      slyData: {
        reads: ["nordgrid_reservation_token", "escrow_receipt_id"],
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
          "carbonGPerKwh",
          "buyerOrg",
          "buyerEmail",
        ],
        properties: {
          quoteId: { type: "string", minLength: 3, maxLength: 32, description: "Quote identifier being settled." },
          providerId: { type: "string", enum: [...DeskData.SETTLEMENT_PROVIDERS], description: "Issuing compute provider." },
          clusterId: { type: "string", minLength: 2, maxLength: 48, description: "Target cluster identifier." },
          gpuHours: { type: "integer", minimum: 10, maximum: 100000, description: "GPU-hours committed." },
          expectedTotalCents: { type: "integer", minimum: 1, maximum: 100000000, description: "Expected total price in integer USD cents (must match signedQuote.totalCents)." },
          carbonGPerKwh: { type: "number", minimum: 0, maximum: 500, description: "Expected carbon intensity in gCO2e/kWh." },
          buyerOrg: { type: "string", minLength: 1, maxLength: 80, description: "Buyer organization name." },
          buyerEmail: { type: "string", format: "email", maxLength: 120, description: "Buyer contact email." },
          signedQuote: DeskData.quoteInputSchema(true),
          policySnapshot: DeskData.policySnapshotSchema(),
        },
      },
      execute: (args, context) => App.getPage().commitSettlement(args, context),
    });

    actions.register({
      name: "revoke_settlement",
      description: "Revoke a committed settlement and issue a signed ECDSA P-256 revocation receipt. Always call website_lookup_settlement in this turn first and pass cancellation.feeCents as expectedFeeCents. Browser asks visitor to confirm first.",
      effect: "irreversible",
      availability: "local-only",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["receiptId", "buyerEmail", "expectedFeeCents", "reason"],
        properties: {
          receiptId: { type: "string", minLength: 3, maxLength: 24, description: "Receipt ID to revoke." },
          buyerEmail: { type: "string", format: "email", maxLength: 120, description: "Buyer email on the receipt." },
          expectedFeeCents: { type: "integer", minimum: 0, maximum: 100000000, description: "Current cancellation.feeCents from website_lookup_settlement." },
          reason: { type: "string", minLength: 1, maxLength: 300, description: "Reason for revoking this settlement." },
        },
      },
      execute: (args) => App.getPage().revokeSettlement(args),
    });
  }
}

export const registerActions = SiteActions.registerActions;
