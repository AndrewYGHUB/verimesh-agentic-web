/**
 * <oaw-trust-inspector> Zero-dependency Web Component for Open Agentic Web trust auditing.
 * - Live protocol badges: CORS, closed peer policy, zero-wildcard sly_data, CRUSE v1, A2A/NANDA fingerprint
 * - Interactive WebCrypto ECDSA P-256 quote & receipt verifier
 * - Listens to `verimesh:receipt-issued` (and `verimesh:quote-issued`) window events
 * - One-click "+1 cent tamper" live cryptographic rejection demo
 */
import { verifyEnvelope } from "./crypto-receipt.js";

function scanSlyDataWildcards(node, found = []) {
  if (!node || typeof node !== "object") return found;
  if (Array.isArray(node)) {
    for (const item of node) scanSlyDataWildcards(item, found);
    return found;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "sly_data") {
      if (value === true || value === "*") {
        found.push(String(value));
      } else if (Array.isArray(value)) {
        for (const entry of value) {
          if (entry === "*" || entry === true) found.push(String(entry));
        }
      } else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) {
          if (k === "*" || v === true || v === "*") found.push(`${k}:${String(v)}`);
        }
      }
    } else if (value && typeof value === "object") {
      scanSlyDataWildcards(value, found);
    }
  }
  return found;
}

/**
 * Pure inspection helper usable in both browser and Node unit tests.
 *
 * @param {{manifest?: object | null, network?: object | null, agentCard?: object | null, nandaAgent?: object | null, corsHeader?: string | null}} artifacts
 * @returns {Array<{id: string, label: string, status: "pass" | "warn" | "fail", detail: string}>}
 */
export function inspectProtocolArtifacts({
  manifest = null,
  network = null,
  agentCard = null,
  nandaAgent = null,
  corsHeader = null,
} = {}) {
  const badges = [];

  // 1. CORS public discovery badge
  const corsOk = corsHeader === "*" || (typeof corsHeader === "string" && corsHeader.trim().length > 0);
  badges.push({
    id: "cors",
    label: "CORS Discovery",
    status: corsOk ? "pass" : (manifest ? "warn" : "fail"),
    detail: corsOk
      ? `Access-Control-Allow-Origin: ${corsHeader}`
      : (manifest ? "Manifest reachable (same-origin)" : "Manifest unreachable"),
  });

  // 2. Closed peer policy badge
  const policyMode = manifest?.peer_policy?.mode || manifest?.web_policy?.mode || "unknown";
  const peerCount = Array.isArray(manifest?.allowed_peers) ? manifest.allowed_peers.length : 0;
  badges.push({
    id: "peer-policy",
    label: "Peer Policy",
    status: policyMode === "closed" ? "pass" : "fail",
    detail: policyMode === "closed"
      ? `closed (${peerCount} allowed peer${peerCount === 1 ? "" : "s"})`
      : `mode="${policyMode}" (expected closed)`,
  });

  // 3. sly_data zero-wildcard badge
  const wildcards = network ? scanSlyDataWildcards(network) : [];
  badges.push({
    id: "sly-data",
    label: "sly_data Isolation",
    status: network ? (wildcards.length === 0 ? "pass" : "fail") : "warn",
    detail: !network
      ? "Network JSON not loaded"
      : (wildcards.length === 0 ? "0 wildcards (explicit allowlist)" : `Wildcard detected: ${wildcards.join(", ")}`),
  });

  // 4. CRUSE v1 badge
  const cruseVersion = network?.cruse?.version;
  badges.push({
    id: "cruse",
    label: "CRUSE Generative UI",
    status: cruseVersion === 1 ? "pass" : "warn",
    detail: cruseVersion === 1 ? "CRUSE v1 enabled" : "CRUSE v1 not detected",
  });

  // 5. A2A & NANDA discovery + fingerprint badge
  const a2aFp = agentCard?.verification?.keyFingerprint
    || agentCard?.signing?.keyFingerprint
    || agentCard?.keyFingerprint
    || agentCard?.security?.keyFingerprint
    || null;
  const nandaFp = nandaAgent?.verification?.keyFingerprint
    || nandaAgent?.signing?.keyFingerprint
    || nandaAgent?.keyFingerprint
    || null;
  const hasA2a = Boolean(agentCard && typeof agentCard === "object");
  const hasNanda = Boolean(nandaAgent && typeof nandaAgent === "object");
  const fpConsistent = (!a2aFp || !nandaFp) ? true : a2aFp === nandaFp;
  const shownFp = a2aFp || nandaFp;

  badges.push({
    id: "a2a-nanda",
    label: "A2A / NANDA",
    status: hasA2a && hasNanda && fpConsistent ? "pass" : (hasA2a || hasNanda ? "warn" : "fail"),
    detail: hasA2a && hasNanda
      ? (fpConsistent
        ? `A2A + NANDA active${shownFp ? ` · fp ${String(shownFp).slice(0, 12)}...` : ""}`
        : "A2A/NANDA key fingerprint mismatch")
      : `A2A: ${hasA2a ? "ok" : "missing"}, NANDA: ${hasNanda ? "ok" : "missing"}`,
  });

  return badges;
}

const INSPECTOR_STYLES = `
:host {
  display: block;
  min-width: 0;
  color: #111827;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
*, *::before, *::after {
  box-sizing: border-box;
}
.oti-shell {
  background: #ffffff;
  border: 1px solid #d1d5db;
  border-radius: 12px;
  padding: 18px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
}
.oti-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-bottom: 1px solid #e5e7eb;
  padding-bottom: 12px;
  min-width: 0;
}
.oti-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: #0f172a;
}
.oti-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: #475569;
}
.oti-badges {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 10px;
  min-width: 0;
}
.oti-badge {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 10px 12px;
  background: #f8fafc;
  min-width: 0;
  overflow-wrap: anywhere;
}
.oti-badge[data-status="pass"] {
  border-color: #86efac;
  background: #f0fdf4;
}
.oti-badge[data-status="warn"] {
  border-color: #fcd34d;
  background: #fffbeb;
}
.oti-badge[data-status="fail"] {
  border-color: #fca5a5;
  background: #fef2f2;
}
.oti-badge-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 700;
  color: #0f172a;
}
.oti-pill {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 999px;
  letter-spacing: 0.04em;
  flex-shrink: 0;
}
.oti-badge[data-status="pass"] .oti-pill { background: #166534; color: #ffffff; }
.oti-badge[data-status="warn"] .oti-pill { background: #92400e; color: #ffffff; }
.oti-badge[data-status="fail"] .oti-pill { background: #991b1b; color: #ffffff; }
.oti-badge-detail {
  margin-top: 5px;
  font-size: 11px;
  line-height: 1.4;
  color: #334155;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow-wrap: anywhere;
}
.oti-verifier {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
}
.oti-label {
  font-size: 12px;
  font-weight: 700;
  color: #0f172a;
}
.oti-textarea {
  width: 100%;
  min-width: 0;
  min-height: 132px;
  padding: 10px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
  color: #0f172a;
  background: #f8fafc;
  resize: vertical;
}
.oti-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.oti-btn {
  appearance: none;
  border: 1px solid #0f172a;
  border-radius: 7px;
  padding: 8px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  background: #0f172a;
  color: #ffffff;
}
.oti-btn:hover { opacity: 0.92; }
.oti-btn-secondary {
  background: #ffffff;
  color: #0f172a;
  border-color: #cbd5e1;
}
.oti-btn-danger {
  background: #991b1b;
  border-color: #991b1b;
  color: #ffffff;
}
.oti-result {
  border-radius: 8px;
  padding: 12px;
  font-size: 12px;
  line-height: 1.5;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  min-width: 0;
  overflow-wrap: anywhere;
}
.oti-result[data-state="pass"] {
  border-color: #22c55e;
  background: #f0fdf4;
  color: #14532d;
}
.oti-result[data-state="fail"] {
  border-color: #ef4444;
  background: #fef2f2;
  color: #7f1d1d;
}
.oti-meta-grid {
  margin-top: 8px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  min-width: 0;
}
`;

const BaseElement = typeof HTMLElement !== "undefined" ? HTMLElement : class {};

export class OawTrustInspector extends BaseElement {
  static get observedAttributes() {
    return ["manifest-url", "agent-card-url", "nanda-url", "title"];
  }

  constructor() {
    super();
    this._originalEnvelope = null;
    this._onReceiptIssued = (event) => {
      const payload = event?.detail?.receipt || event?.detail;
      if (payload && typeof payload === "object") {
        this.loadEnvelope(payload, { autoVerify: true });
      }
    };
    if (typeof this.attachShadow === "function") {
      this._root = this.attachShadow({ mode: "open" });
    }
  }

  connectedCallback() {
    this._renderSkeleton();
    if (typeof window !== "undefined") {
      window.addEventListener("verimesh:receipt-issued", this._onReceiptIssued);
      window.addEventListener("verimesh:quote-issued", this._onReceiptIssued);
    }
    this.refreshProtocolBadges();
  }

  disconnectedCallback() {
    if (typeof window !== "undefined") {
      window.removeEventListener("verimesh:receipt-issued", this._onReceiptIssued);
      window.removeEventListener("verimesh:quote-issued", this._onReceiptIssued);
    }
  }

  attributeChangedCallback() {
    if (this._root && this._root.childElementCount > 0) {
      const titleEl = this._root.querySelector(".oti-title");
      if (titleEl) {
        titleEl.textContent = this.getAttribute("title") || "Open Agentic Web Trust Inspector";
      }
      this.refreshProtocolBadges();
    }
  }

  _renderSkeleton() {
    if (!this._root) return;
    this._root.textContent = "";

    const style = document.createElement("style");
    style.textContent = INSPECTOR_STYLES;

    const shell = document.createElement("section");
    shell.className = "oti-shell";
    shell.setAttribute("aria-label", "Open Agentic Web Trust Inspector");

    const header = document.createElement("div");
    header.className = "oti-header";

    const headingWrap = document.createElement("div");
    const title = document.createElement("h3");
    title.className = "oti-title";
    title.textContent = this.getAttribute("title") || "Open Agentic Web Trust Inspector";
    const subtitle = document.createElement("p");
    subtitle.className = "oti-subtitle";
    subtitle.textContent = "Live OAW MVP 0.3, A2A/NANDA discovery & offline WebCrypto ECDSA P-256 verification";
    headingWrap.append(title, subtitle);

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "oti-btn oti-btn-secondary";
    refreshBtn.textContent = "Refresh Protocol Audit";
    refreshBtn.addEventListener("click", () => this.refreshProtocolBadges());

    header.append(headingWrap, refreshBtn);

    const badges = document.createElement("div");
    badges.className = "oti-badges";
    badges.dataset.role = "badges";

    const verifier = document.createElement("div");
    verifier.className = "oti-verifier";

    const label = document.createElement("label");
    label.className = "oti-label";
    label.textContent = "Signed Quote / Verifiable Receipt JSON (ECDSA P-256 Offline Verifier)";

    const textarea = document.createElement("textarea");
    textarea.className = "oti-textarea";
    textarea.dataset.role = "envelope-input";
    textarea.placeholder = "Paste a signed quote or receipt JSON, or trigger a settlement/quote on this site to auto-load...";

    const actions = document.createElement("div");
    actions.className = "oti-actions";

    const verifyBtn = document.createElement("button");
    verifyBtn.type = "button";
    verifyBtn.className = "oti-btn";
    verifyBtn.textContent = "Verify ECDSA Signature";
    verifyBtn.addEventListener("click", () => this.verifyCurrentInput());

    const tamperBtn = document.createElement("button");
    tamperBtn.type = "button";
    tamperBtn.className = "oti-btn oti-btn-danger";
    tamperBtn.textContent = "Simulate +1¢ Tamper";
    tamperBtn.addEventListener("click", () => this.simulateOneCentTamper());

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "oti-btn oti-btn-secondary";
    restoreBtn.textContent = "Restore Original";
    restoreBtn.addEventListener("click", () => this.restoreOriginal());

    actions.append(verifyBtn, tamperBtn, restoreBtn);

    const result = document.createElement("div");
    result.className = "oti-result";
    result.dataset.role = "verify-result";
    result.setAttribute("aria-live", "polite");
    result.textContent = "Ready. Paste a signed envelope or issue a quote/receipt to verify offline in WebCrypto.";

    verifier.append(label, textarea, actions, result);
    shell.append(header, badges, verifier);
    this._root.append(style, shell);
  }

  async _fetchJson(url) {
    if (!url || typeof fetch !== "function") {
      return { ok: false, data: null, cors: null };
    }
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) {
        return { ok: false, data: null, cors: response.headers.get("access-control-allow-origin") };
      }
      const data = await response.json();
      return { ok: true, data, cors: response.headers.get("access-control-allow-origin") };
    } catch {
      return { ok: false, data: null, cors: null };
    }
  }

  async refreshProtocolBadges() {
    if (!this._root) return;
    const manifestUrl = this.getAttribute("manifest-url") || "./agent-manifest.json";
    const agentCardUrl = this.getAttribute("agent-card-url") || "./.well-known/agent-card.json";
    const nandaUrl = this.getAttribute("nanda-url") || "./.well-known/nanda-agent.json";

    const [manifestRes, agentCardRes, nandaRes] = await Promise.all([
      this._fetchJson(manifestUrl),
      this._fetchJson(agentCardUrl),
      this._fetchJson(nandaUrl),
    ]);

    let networkData = null;
    const networkPath = manifestRes.data?.networks?.[0]?.hocon;
    if (typeof networkPath === "string" && networkPath.trim()) {
      const resolvedNetworkUrl = typeof window !== "undefined"
        ? new URL(networkPath, new URL(manifestUrl, window.location.href)).href
        : networkPath;
      const networkRes = await this._fetchJson(resolvedNetworkUrl);
      networkData = networkRes.data;
    }

    const badges = inspectProtocolArtifacts({
      manifest: manifestRes.data,
      network: networkData,
      agentCard: agentCardRes.data,
      nandaAgent: nandaRes.data,
      corsHeader: manifestRes.cors,
    });
    this._renderBadges(badges);
  }

  _renderBadges(badges) {
    const container = this._root?.querySelector('[data-role="badges"]');
    if (!container) return;
    container.textContent = "";
    for (const badge of badges) {
      const card = document.createElement("div");
      card.className = "oti-badge";
      card.dataset.status = badge.status;

      const top = document.createElement("div");
      top.className = "oti-badge-top";
      const label = document.createElement("span");
      label.textContent = badge.label;
      const pill = document.createElement("span");
      pill.className = "oti-pill";
      pill.textContent = badge.status;
      top.append(label, pill);

      const detail = document.createElement("div");
      detail.className = "oti-badge-detail";
      detail.textContent = badge.detail;

      card.append(top, detail);
      container.append(card);
    }
  }

  loadEnvelope(envelope, { autoVerify = true } = {}) {
    if (!envelope || typeof envelope !== "object") return;
    this._originalEnvelope = structuredClone(envelope);
    const textarea = this._root?.querySelector('[data-role="envelope-input"]');
    if (textarea) {
      textarea.value = JSON.stringify(envelope, null, 2);
    }
    if (autoVerify) {
      this.verifyCurrentInput();
    }
  }

  async verifyCurrentInput() {
    const textarea = this._root?.querySelector('[data-role="envelope-input"]');
    const resultEl = this._root?.querySelector('[data-role="verify-result"]');
    if (!textarea || !resultEl) return null;

    const raw = textarea.value.trim();
    if (!raw) {
      this._renderResult(resultEl, { ok: false, reason: "Input is empty. Paste a signed quote or receipt JSON first." });
      return null;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this._renderResult(resultEl, { ok: false, reason: `Invalid JSON: ${error.message}` });
      return null;
    }

    if (!this._originalEnvelope) {
      this._originalEnvelope = structuredClone(parsed);
    }
    const verdict = await verifyEnvelope(parsed);
    this._renderResult(resultEl, verdict, parsed);
    return verdict;
  }

  async simulateOneCentTamper() {
    const textarea = this._root?.querySelector('[data-role="envelope-input"]');
    const resultEl = this._root?.querySelector('[data-role="verify-result"]');
    if (!textarea || !resultEl) return null;

    const raw = textarea.value.trim();
    if (!raw) {
      this._renderResult(resultEl, { ok: false, reason: "Load or paste a signed quote/receipt before simulating tamper." });
      return null;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this._renderResult(resultEl, { ok: false, reason: `Invalid JSON: ${error.message}` });
      return null;
    }

    if (!this._originalEnvelope) {
      this._originalEnvelope = structuredClone(parsed);
    }

    const tampered = structuredClone(parsed);
    if (typeof tampered.totalCents === "number") {
      tampered.totalCents += 1;
    } else if (typeof tampered.carbonGPerKwh === "number") {
      tampered.carbonGPerKwh += 1;
    } else {
      tampered.tamperedDeltaCents = 1;
    }

    textarea.value = JSON.stringify(tampered, null, 2);
    const verdict = await verifyEnvelope(tampered);
    this._renderResult(resultEl, verdict, tampered, { simulatedTamper: true });
    return verdict;
  }

  async restoreOriginal() {
    const textarea = this._root?.querySelector('[data-role="envelope-input"]');
    if (!textarea || !this._originalEnvelope) return;
    textarea.value = JSON.stringify(this._originalEnvelope, null, 2);
    await this.verifyCurrentInput();
  }

  _renderResult(container, verdict, envelope = null, { simulatedTamper = false } = {}) {
    container.textContent = "";
    container.dataset.state = verdict.ok ? "pass" : "fail";

    const headline = document.createElement("strong");
    if (verdict.ok) {
      headline.textContent = "VERIFIED: ECDSA P-256 signature and canonical SHA-256 intent hash match.";
    } else {
      headline.textContent = simulatedTamper
        ? `TAMPER REJECTED (+1¢ modified): ${verdict.reason}`
        : `VERIFICATION FAILED: ${verdict.reason}`;
    }
    container.append(headline);

    const meta = document.createElement("div");
    meta.className = "oti-meta-grid";
    const idValue = envelope?.receiptId || envelope?.quoteId || null;
    if (idValue) {
      const row = document.createElement("div");
      row.textContent = `Document: ${idValue} (${envelope.schemaVersion || "custom"})`;
      meta.append(row);
    }
    if (verdict.keyFingerprint || envelope?.keyFingerprint) {
      const row = document.createElement("div");
      row.textContent = `Key Fingerprint: ${verdict.keyFingerprint || envelope.keyFingerprint}`;
      meta.append(row);
    }
    if (verdict.intentHashSha256 || envelope?.intentHashSha256) {
      const row = document.createElement("div");
      row.textContent = `Intent SHA-256: ${verdict.intentHashSha256 || envelope.intentHashSha256}`;
      meta.append(row);
    }
    if (meta.childElementCount > 0) {
      container.append(meta);
    }
  }
}

if (typeof customElements !== "undefined" && typeof HTMLElement !== "undefined" && !customElements.get("oaw-trust-inspector")) {
  customElements.define("oaw-trust-inspector", OawTrustInspector);
}
