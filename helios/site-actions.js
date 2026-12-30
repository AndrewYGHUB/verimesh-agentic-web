// Page-local Open Agentic Web actions for HeliosGrid EcoAudit & Escrow.
// All 4 actions declare availability: "local-only". Read actions share exact inputSchema
// with bridge/bridge-actions.js. open_arbitration_escrow is marked effect: "irreversible".

import { HELIOS_READ_SCHEMAS } from "./js/audit-engine.js";
import { App } from "./js/app.js";

class HeliosSiteActions {
  static registerActions(actions) {
    actions.register(HeliosSiteActions.auditorStateAction());
    actions.register(HeliosSiteActions.issueQuoteAction());
    actions.register(HeliosSiteActions.auditQuoteAction());
    actions.register(HeliosSiteActions.openEscrowAction());
  }

  static auditorStateAction() {
    return {
      name: "get_auditor_state",
      description: "Read HeliosGrid fallback compute clusters, EcoAudit compliance criteria, and auditor signing key fingerprint. Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: HELIOS_READ_SCHEMAS.get_auditor_state,
      execute: () => App.page.getAuditorState(),
    };
  }

  static issueQuoteAction() {
    return {
      name: "issue_signed_quote",
      description: "Compute deterministic pricing and carbon metrics for a HeliosGrid solar/nuclear backup cluster and sign an HLQ- quote envelope. Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: HELIOS_READ_SCHEMAS.issue_signed_quote,
      execute: (args) => App.page.issueQuote(args),
    };
  }

  static auditQuoteAction() {
    return {
      name: "audit_signed_quote",
      description: "Independently verify any cross-origin ECDSA P-256 signed quote envelope offline, checking cryptographic signature, expiry, arithmetic, budget, carbon cap, and compliance tags. Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: HELIOS_READ_SCHEMAS.audit_signed_quote,
      execute: (args) => App.page.auditQuote(args),
    };
  }

  static openEscrowAction() {
    return {
      name: "open_arbitration_escrow",
      description: "Open a verifiable arbitration escrow on HeliosGrid EcoAudit. Browser asks the visitor to confirm before executing. Signs and returns an HLE- receipt with disputeWindowHours and policySnapshot.",
      effect: "irreversible",
      availability: "local-only",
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
          "buyerOrg",
          "buyerEmail",
        ],
        properties: {
          quoteId: {
            type: "string",
            minLength: 3,
            maxLength: 32,
            description: "Signed quote ID covered by this escrow.",
          },
          providerId: {
            type: "string",
            enum: ["nordgrid_compute", "helios_ecoaudit", "verimesh_desk"],
            description: "Provider identifier for the escrowed quote.",
          },
          clusterId: {
            type: "string",
            minLength: 2,
            maxLength: 48,
            description: "Cluster identifier.",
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
            description: "Contract value in USD cents.",
          },
          carbonCapGPerKwh: {
            type: "number",
            minimum: 0,
            maximum: 500,
            description: "Maximum permitted carbon intensity in gCO2e/kWh.",
          },
          disputeWindowHours: {
            type: "integer",
            minimum: 1,
            maximum: 720,
            description: "Arbitration dispute window in hours.",
          },
          buyerOrg: {
            type: "string",
            minLength: 1,
            maxLength: 80,
            description: "Buyer organization name.",
          },
          buyerEmail: {
            type: "string",
            format: "email",
            maxLength: 120,
            description: "Buyer arbitration notice email.",
          },
        },
      },
      execute: (args) => App.page.openEscrow(args),
    };
  }
}

export const registerActions = HeliosSiteActions.registerActions;
