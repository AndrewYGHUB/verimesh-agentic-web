/**
 * Reads governance policies directly from policies.html so the assistant and
 * cross-origin bridge always answer from the exact policy document visitors read.
 */
import { DeskData } from "./data.js";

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

export class PoliciesReader {
  static PAGE = new URL("../policies.html", import.meta.url).href;

  static FALLBACK_SECTIONS = Object.freeze([
    {
      id: "policy-envelope",
      title: "1. Buyer Policy Envelope & Price Drift Guard",
      text: [
        "Every cluster quote is screened against maximum budget (USD), maximum carbon intensity (gCO2e/kWh), required compliance tags, preferred regions, and mandatory audit pass flag.",
        "Supported compliance tags: EU-GDPR, ISO-27001, SOC2-Type2, RE100-Verified, Zero-Egress.",
        "Price drift of 1 cent or more between expectedTotalCents and signedQuote.totalCents aborts settlement immediately.",
      ],
      tables: [],
      links: [],
    },
    {
      id: "cancellation",
      title: "3. Deterministic Tiered Cancellation & Revocation Schedule",
      text: [
        "Committed settlements cannot be edited in place; revoke and commit a new settlement instead.",
        DeskData.CANCELLATION_POLICY.ruleSummary,
      ],
      tables: [
        [
          ["Elapsed Time Since Receipt Issuance", "Revocation Fee", "Fee Drift Protection"],
          ["Within 24 hours of issuance (<= 24h)", "0% (Free cancellation)", "expectedFeeCents must match real-time lookup"],
          ["More than 24 hours after issuance (> 24h)", "10% of total settlement amount", "expectedFeeCents mismatch rejects revocation"],
        ],
      ],
      links: [],
    },
    {
      id: "privacy-sly-data",
      title: "5. Private Context (sly_data) & BYOK Key Isolation",
      text: [
        "Cross-origin private tokens are strictly whitelisted to nordgrid_reservation_token and escrow_receipt_id with zero wildcards.",
        "commit_settlement binds SHA-256 digests of available private tokens into auditDigest without exposing plaintext tokens.",
      ],
      tables: [],
      links: [],
    },
  ]);

  static async read() {
    if (typeof DOMParser === "undefined" || typeof fetch !== "function") {
      return {
        page: PoliciesReader.PAGE,
        cancellationPolicy: DeskData.CANCELLATION_POLICY,
        sections: structuredClone(PoliciesReader.FALLBACK_SECTIONS),
      };
    }

    const response = await fetch(PoliciesReader.PAGE);
    if (!response.ok) {
      throw new Error(`Governance policies page could not be loaded (HTTP ${response.status}).`);
    }
    const html = await toTrustedHtml(await response.text());
    const doc = new DOMParser().parseFromString(html, "text/html");
    const sections = [];
    for (const section of doc.querySelectorAll("main section")) {
      sections.push(PoliciesReader.extractSection(section));
    }
    return {
      page: PoliciesReader.PAGE,
      cancellationPolicy: DeskData.CANCELLATION_POLICY,
      sections,
    };
  }

  static extractSection(section) {
    const heading = section.querySelector("h1, h2");
    const text = [];
    for (const item of section.querySelectorAll("h3, p, li")) {
      const cleaned = DeskData.plainText(item.textContent);
      if (cleaned) text.push(cleaned);
    }
    const tables = [];
    for (const table of section.querySelectorAll("table")) {
      const rows = [];
      for (const row of table.querySelectorAll("tr")) {
        const cells = [];
        for (const cell of row.querySelectorAll("th, td")) {
          cells.push(DeskData.plainText(cell.textContent));
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) tables.push(rows);
    }
    const links = [];
    for (const anchor of section.querySelectorAll("a[href]")) {
      links.push({
        text: DeskData.plainText(anchor.textContent),
        href: new URL(anchor.getAttribute("href"), PoliciesReader.PAGE).href,
      });
    }
    return {
      id: section.id || "overview",
      title: heading ? DeskData.plainText(heading.textContent) : "",
      text,
      tables,
      links,
    };
  }
}
