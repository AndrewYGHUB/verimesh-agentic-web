# `oaw-trust-kit`

A zero-dependency, browser- and Node 22+-compatible ESM trust toolkit for **Open Agentic Web (OAW)** sites. Provides deterministic WebCrypto ECDSA P-256 signing and offline verification, declarative buyer policy enforcement with price-drift rejection, CRUSE v1 presentation builders, and a drop-in `<oaw-trust-inspector>` Web Component.

---

## Modules

| File | Purpose | Environment |
|---|---|---|
| `crypto-receipt.js` | Deterministic canonical JSON, SHA-256 digests, WebCrypto ECDSA P-256 identity management, envelope signing & tamper-evident offline verification. | Browser & Node >= 22 |
| `policy-guard.js` | Declarative procurement policy evaluation (budget, carbon intensity, compliance tags, preferred regions, mandatory audit pass), 0-100 Pareto ranking, and strict price-drift checking. | Browser & Node >= 22 |
| `cruse-builders.js` | Spec-compliant CRUSE v1 presentation builders (`chart`, `table`, `choice`, `form`, `info`, `report`) passing runtime `normalizePresentation` with zero issues. | Browser & Node >= 22 |
| `trust-inspector.js` | `<oaw-trust-inspector>` Web Component displaying live OAW/A2A/NANDA protocol trust badges, interactive ECDSA verification, `verimesh:receipt-issued` event listening, and 1-cent tamper demonstration. | Browser (safe to import in Node) |

---

## API Usage

### 1. Signed Quotes & Verifiable Receipts (`crypto-receipt.js`)

```js
import {
  canonicalJson,
  sha256Hex,
  generateSigningIdentity,
  getOrCreateSiteIdentity,
  signEnvelope,
  verifyEnvelope,
} from "./crypto-receipt.js";

// Create or reuse a persistent P-256 signing identity (localStorage in browsers, memory cache in Node)
const identity = await getOrCreateSiteIdentity("my_site_signer_v1", "nordgrid-compute");

// Sign any quote or receipt payload (adds intentHashSha256, signatureAlg, signatureB64, keyFingerprint, publicKeyJwk)
const signed = await signEnvelope({
  schemaVersion: "oaw-quote/1.0",
  quoteId: "NGQ-AB12CD34",
  totalCents: 145000,
  carbonGPerKwh: 12,
}, identity);

// Verify offline without contacting the issuer
const result = await verifyEnvelope(signed);
// => { ok: true, keyFingerprint: "...", intentHashSha256: "...", algorithm: "ECDSA-P256-SHA256" }

// Tampering any field by 1 cent or 1 gram fails immediately
const tampered = { ...signed, totalCents: signed.totalCents + 1 };
const bad = await verifyEnvelope(tampered);
// => { ok: false, reason: "Payload intentHashSha256 mismatch (tampered payload)", ... }
```

### 2. Policy Guard & Price-Drift Detection (`policy-guard.js`)

```js
import {
  DEFAULT_POLICY,
  evaluateQuotePolicy,
  rankQuotesByPolicy,
  checkPriceDrift,
} from "./policy-guard.js";

const policy = {
  ...DEFAULT_POLICY,
  maxBudgetCents: 200000,
  maxCarbonGPerKwh: 25,
  requiredCompliance: ["EU-GDPR", "ISO-27001"],
  preferredRegions: ["NO-West", "IS-Reykjavik"],
  requireAuditPass: true,
};

const ranking = rankQuotesByPolicy(quotes, policy, auditsByQuoteId);
console.log(ranking.recommended?.quoteId, ranking.recommended?.paretoScore);

const drift = checkPriceDrift(145000, 145001);
// => { ok: false, expectedTotalCents: 145000, actualTotalCents: 145001, deltaCents: 1, reason: "..." }
```

### 3. CRUSE v1 Presentation Builders (`cruse-builders.js`)

```js
import {
  buildQuoteComparisonPresentation,
  buildProcurementIntakeForm,
  buildReceiptInfoPresentation,
} from "./cruse-builders.js";

const comparisonUi = buildQuoteComparisonPresentation(quotes, ranking);
const intakeUi = buildProcurementIntakeForm({ gpuModel: "H100-SXM", gpuHours: 500 });
const receiptUi = buildReceiptInfoPresentation(signedReceipt, verificationResult);
```

### 4. Drop-in Trust Inspector (`trust-inspector.js`)

```html
<script type="module" src="./kit/trust-inspector.js"></script>

<oaw-trust-inspector
  title="Origin Trust & Receipt Inspector"
  manifest-url="./agent-manifest.json"
  agent-card-url="./.well-known/agent-card.json"
  nanda-url="./.well-known/nanda-agent.json">
</oaw-trust-inspector>
```

Whenever your application issues a signed receipt or quote, dispatch a browser event so the inspector automatically loads and verifies it:

```js
window.dispatchEvent(new CustomEvent("verimesh:receipt-issued", {
  detail: signedReceipt,
}));
```

---

## License

Apache License, Version 2.0.
