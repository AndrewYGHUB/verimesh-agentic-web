// Actions NordGrid Compute Exchange exposes to VeriMesh Desk over the cross-origin Action Bridge.
// Three read-only actions match site-actions.js inputSchema 100%; one irreversible action runs
// inside NordGrid's own confirmation window (ReserveWindow) and returns nordgrid_reservation_token via sly_data.

import { NORDGRID_CLUSTERS, PRIORITY_TIERS, PROVIDER_META, todayIsoDate } from "../js/catalog.js";
import {
  NORDGRID_READ_SCHEMAS,
  getNordGridIdentity,
  issueSignedQuote,
  searchNordGridClusters,
} from "../js/quote-engine.js";
import { ReserveWindow } from "./reserve-window.js";
import { SavedReservations } from "./saved-reservations.js";

class NordGridBridgeActions {
  static CALLERS = ["https://andrewyghub.github.io"];

  static registerActions(actions) {
    actions.register(NordGridBridgeActions.providerStateAction());
    actions.register(NordGridBridgeActions.searchClustersAction());
    actions.register(NordGridBridgeActions.issueQuoteAction());
    actions.register(ReserveWindow.definition());
  }

  static providerStateAction() {
    return {
      name: "get_provider_state",
      description: "Read NordGrid Compute Exchange clusters, carbon intensity, compliance tags, priority tiers, remaining GPU-hours, and signing key fingerprint. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: NordGridBridgeActions.CALLERS,
      inputSchema: NORDGRID_READ_SCHEMAS.get_provider_state,
      execute: NordGridBridgeActions.getProviderState,
    };
  }

  static async getProviderState() {
    const reserved = SavedReservations.reservedHoursByCluster();
    const identity = await getNordGridIdentity();
    return {
      ok: true,
      providerId: PROVIDER_META.providerId,
      providerName: PROVIDER_META.providerName,
      today: todayIsoDate(),
      keyFingerprint: identity.keyFingerprint,
      signatureAlg: "ECDSA-P256-SHA256",
      greenCertFeeRate: PROVIDER_META.greenCertFeeRate,
      priorityTiers: PRIORITY_TIERS,
      clusters: NORDGRID_CLUSTERS.map((c) => ({
        ...c,
        complianceTags: [...c.complianceTags],
        remainingGpuHours: Math.max(0, c.availableGpuHours - Number(reserved[c.clusterId] || 0)),
      })),
      peers: PROVIDER_META.peers,
      contactEmail: PROVIDER_META.contactEmail,
    };
  }

  static searchClustersAction() {
    return {
      name: "search_clusters",
      description: "Filter NordGrid zero-carbon GPU clusters by optional GPU model, minimum GPU-hours, maximum carbon intensity (gCO2e/kWh), and region. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: NordGridBridgeActions.CALLERS,
      inputSchema: NORDGRID_READ_SCHEMAS.search_clusters,
      execute: (args) => searchNordGridClusters(args, SavedReservations.reservedHoursByCluster()),
    };
  }

  static issueQuoteAction() {
    return {
      name: "issue_signed_quote",
      description: "Compute deterministic pricing and carbon metrics for a NordGrid cluster and issue an ECDSA P-256 signed quote envelope (NGQ-...). Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: NordGridBridgeActions.CALLERS,
      inputSchema: NORDGRID_READ_SCHEMAS.issue_signed_quote,
      execute: (args) => issueSignedQuote(args, { reservedByCluster: SavedReservations.reservedHoursByCluster() }),
    };
  }
}

export const registerActions = NordGridBridgeActions.registerActions;
