// Actions HeliosGrid EcoAudit & Escrow shares over the cross-origin Action Bridge.
// Three read-only actions match site-actions.js inputSchema 100%; open_arbitration_escrow
// runs in HeliosGrid's confirmation window and returns escrow_receipt_id via sly_data.

import {
  HELIOS_CLUSTERS,
  HELIOS_META,
  HELIOS_PRIORITY_TIERS,
  HELIOS_READ_SCHEMAS,
  auditSignedQuote,
  getHeliosIdentity,
  issueSignedQuote,
  todayIsoDate,
} from "../js/audit-engine.js";
import { EscrowWindow } from "./escrow-window.js";

class HeliosBridgeActions {
  static CALLERS = ["https://andrewyghub.github.io"];

  static registerActions(actions) {
    actions.register(HeliosBridgeActions.auditorStateAction());
    actions.register(HeliosBridgeActions.issueQuoteAction());
    actions.register(HeliosBridgeActions.auditQuoteAction());
    actions.register(EscrowWindow.definition());
  }

  static auditorStateAction() {
    return {
      name: "get_auditor_state",
      description: "Read HeliosGrid fallback compute clusters, EcoAudit compliance criteria, and auditor signing key fingerprint. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: HeliosBridgeActions.CALLERS,
      inputSchema: HELIOS_READ_SCHEMAS.get_auditor_state,
      execute: HeliosBridgeActions.getAuditorState,
    };
  }

  static async getAuditorState() {
    const identity = await getHeliosIdentity();
    return {
      ok: true,
      providerId: HELIOS_META.providerId,
      providerName: HELIOS_META.providerName,
      today: todayIsoDate(),
      keyFingerprint: identity.keyFingerprint,
      signatureAlg: "ECDSA-P256-SHA256",
      escrowBondRate: HELIOS_META.escrowBondRate,
      auditStandards: ["ECDSA-P256-SHA256", "ISO-14064-Grid-Intensity", "OAW-Quote-1.0"],
      priorityTiers: HELIOS_PRIORITY_TIERS,
      clusters: HELIOS_CLUSTERS.map((c) => ({ ...c, complianceTags: [...c.complianceTags] })),
      peers: HELIOS_META.peers,
      contactEmail: HELIOS_META.contactEmail,
    };
  }

  static issueQuoteAction() {
    return {
      name: "issue_signed_quote",
      description: "Compute deterministic pricing and carbon metrics for a HeliosGrid solar/nuclear backup cluster and sign an HLQ- quote envelope. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: HeliosBridgeActions.CALLERS,
      inputSchema: HELIOS_READ_SCHEMAS.issue_signed_quote,
      execute: (args) => issueSignedQuote(args),
    };
  }

  static auditQuoteAction() {
    return {
      name: "audit_signed_quote",
      description: "Independently verify any cross-origin ECDSA P-256 signed quote envelope offline, checking cryptographic signature, expiry, arithmetic, budget, carbon cap, and compliance tags. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: HeliosBridgeActions.CALLERS,
      inputSchema: HELIOS_READ_SCHEMAS.audit_signed_quote,
      execute: (args) => auditSignedQuote(args),
    };
  }
}

export const registerActions = HeliosBridgeActions.registerActions;
