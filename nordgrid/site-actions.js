// Page-local Open Agentic Web actions for NordGrid Compute Exchange.
// All 4 actions declare availability: "local-only". Read actions share exact inputSchema
// with bridge/bridge-actions.js. lock_capacity_reservation is marked effect: "irreversible".

import { CLUSTER_IDS } from "./js/catalog.js";
import { NORDGRID_READ_SCHEMAS } from "./js/quote-engine.js";
import { App } from "./js/app.js";

class NordGridSiteActions {
  static registerActions(actions) {
    actions.register(NordGridSiteActions.providerStateAction());
    actions.register(NordGridSiteActions.searchClustersAction());
    actions.register(NordGridSiteActions.issueQuoteAction());
    actions.register(NordGridSiteActions.lockCapacityAction());
  }

  static providerStateAction() {
    return {
      name: "get_provider_state",
      description: "Read NordGrid Compute Exchange clusters, carbon intensity, compliance tags, priority tiers, remaining GPU-hours, and signing key fingerprint. Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: NORDGRID_READ_SCHEMAS.get_provider_state,
      execute: () => App.page.getProviderState(),
    };
  }

  static searchClustersAction() {
    return {
      name: "search_clusters",
      description: "Filter NordGrid zero-carbon GPU clusters by optional GPU model, minimum GPU-hours, maximum carbon intensity (gCO2e/kWh), and region. Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: NORDGRID_READ_SCHEMAS.search_clusters,
      execute: (args) => App.page.searchClusters(args),
    };
  }

  static issueQuoteAction() {
    return {
      name: "issue_signed_quote",
      description: "Compute deterministic pricing and carbon metrics for a NordGrid cluster and issue an ECDSA P-256 signed quote envelope (NGQ-...). Changes nothing.",
      effect: "read",
      availability: "local-only",
      inputSchema: NORDGRID_READ_SCHEMAS.issue_signed_quote,
      execute: (args) => App.page.issueQuote(args),
    };
  }

  static lockCapacityAction() {
    return {
      name: "lock_capacity_reservation",
      description: "Lock zero-carbon GPU compute capacity on NordGrid after verifying expectedTotalCents for price drift. Browser asks the visitor to confirm before executing. Signs and returns an NGR- receipt.",
      effect: "irreversible",
      availability: "local-only",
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
          "buyerOrg",
          "buyerEmail",
        ],
        properties: {
          quoteId: {
            type: "string",
            minLength: 3,
            maxLength: 32,
            description: "Signed quote ID (NGQ-...) from website_issue_signed_quote.",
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
            description: "Start date in YYYY-MM-DD format.",
          },
          priorityTier: {
            type: "string",
            enum: ["spot-flex", "reserved-sla", "dedicated-burst"],
            description: "Scheduling priority tier.",
          },
          expectedTotalCents: {
            type: "integer",
            minimum: 1,
            maximum: 100000000,
            description: "Expected total price in USD cents for price-drift guard.",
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
            description: "Buyer contact email address.",
          },
        },
      },
      execute: (args) => App.page.lockReservation(args),
    };
  }
}

export const registerActions = NordGridSiteActions.registerActions;
