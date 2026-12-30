# VeriMesh

**VeriMesh** is a zero-backend, multi-origin reference implementation for verifiable green compute procurement and arbitration built on **Open Agentic Web MVP Profile 0.3**, **CRUSE v1** generative UI, browser-native **WebCrypto ECDSA P-256** signed receipts, and **A2A / NANDA** discovery metadata.

All agent reasoning, cross-origin federation, policy evaluation, and cryptographic verification execute directly inside the visitor's browser with Bring-Your-Own-Key (BYOK) isolation. No server-side proxy or third-party CDN is required.

---

## Live HTTPS Demos & Source Repository

- **GitHub Repository**: https://github.com/AndrewYGHUB/verimesh-agentic-web
- **VeriMesh Procurement Desk** (`verimesh_desk`): https://andrewyghub.github.io/verimesh-agentic-web/ ([agent-manifest.json](https://andrewyghub.github.io/verimesh-agentic-web/agent-manifest.json) · [verimesh_desk.network.json](https://andrewyghub.github.io/verimesh-agentic-web/verimesh_desk.network.json))
- **NordGrid Green Compute Exchange** (`nordgrid_compute`): https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/ ([agent-manifest.json](https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/agent-manifest.json) · [nordgrid_compute.network.json](https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/nordgrid_compute.network.json))
- **HeliosGrid Reserve & EcoAudit** (`helios_ecoaudit`): https://andrewyghub.github.io/verimesh-agentic-web/helios/ ([agent-manifest.json](https://andrewyghub.github.io/verimesh-agentic-web/helios/agent-manifest.json) · [helios_ecoaudit.network.json](https://andrewyghub.github.io/verimesh-agentic-web/helios/helios_ecoaudit.network.json))

All three live HTTPS endpoints serve CORS-enabled manifests, compiled `.network.json` graphs, `.well-known/agent-card.json` (A2A), `.well-known/nanda-agent.json` (NANDA), and interactive offline WebCrypto ECDSA P-256 verification without requiring an API key.

---

## Architecture Overview

VeriMesh federates three independent static origins (and also builds a unified GitHub Pages HTTPS bundle) alongside a standalone, zero-dependency browser/Node ESM trust toolkit (`packages/oaw-trust-kit`):

| Origin / Package | Local Loopback Origin | Live HTTPS Demo | Multi-Origin Deployment Default | Responsibilities |
|---|---|---|---|---|
| **Origin 1: `verimesh-desk`** | `http://127.0.0.1:8080` | `https://andrewyghub.github.io/verimesh-agentic-web/` | `https://verimesh-desk.pages.dev` | Buyer procurement workbench, 3-agent internal network (`verimesh_concierge`, `procurement_negotiator`, `settlement_executor`), CRUSE chart/table/form rendering, receipt verifier, local irreversible settlement (`commit_settlement`, `revoke_settlement`). |
| **Origin 2: `nordgrid-compute`** | `http://localhost:8081` | `https://andrewyghub.github.io/verimesh-agentic-web/nordgrid/` | `https://nordgrid-compute.pages.dev` | Nordic hydro/geothermal low-carbon compute exchange (`8-18 gCO2e/kWh`), ECDSA P-256 signed quotes, hidden-iframe read bridge, independent confirmation popup for `lock_capacity_reservation` writing `sly_data.nordgrid_reservation_token`. |
| **Origin 3: `helios-ecoaudit`** | `http://[::1]:8083` | `https://andrewyghub.github.io/verimesh-agentic-web/helios/` | `https://helios-ecoaudit.pages.dev` | Solar/nuclear fallback compute node (`22-35 gCO2e/kWh`) and independent EcoAudit signature & carbon auditor, independent confirmation popup for `open_arbitration_escrow` writing `sly_data.escrow_receipt_id`. |
| **SDK: `packages/oaw-trust-kit`** | Zero-dependency ESM | Bundled at `/kit/` on all three demos | Reusable across any OAW site | Deterministic canonical JSON & WebCrypto ECDSA P-256 signing/verification (`crypto-receipt.js`), declarative policy guard & price-drift protection (`policy-guard.js`), CRUSE v1 presentation builders (`cruse-builders.js`), and `<oaw-trust-inspector>` Web Component (`trust-inspector.js`). |

### Key Protocol & Security Properties

- **Strict Agent Duty Separation**: `verimesh_concierge` handles user interaction and CRUSE synthesis; `procurement_negotiator` gathers cross-origin signed quotes and runs audits; `settlement_executor` is the only agent authorized to invoke irreversible settlement actions.
- **Zero-Wildcard `sly_data` Privacy Channels**: Cross-origin tokens (`nordgrid_reservation_token` and `escrow_receipt_id`) travel exclusively through named per-hop `allow.*.sly_data` allowlists and are hashed into settlement audit digests without ever entering LLM prompts.
- **Closed Peer Policy & Action Bridges**: Each site publishes `agent-manifest.json` with `peer_policy.mode: "closed"`, explicit `allowed_peers`, hidden-iframe read bridges, and `confirmsInWindow: true` cross-origin popups where visitors enter organization and email directly on the target origin.
- **Tamper-Evident WebCrypto Receipts**: Quotes and receipts conform to `contracts/schemas/signed-quote.schema.json` and `contracts/schemas/verifiable-receipt.schema.json`. Changing a single cent or a single gram of carbon intensity breaks both the canonical SHA-256 intent hash and the ECDSA P-256 signature.
- **A2A & NANDA Discovery**: Every origin publishes `.well-known/agent-card.json` and `.well-known/nanda-agent.json` alongside `.well-known/nsdeploy.json`, `.well-known/nsdeploy-agent.json`, and `agent-mcp.json`.

---

## Reusable Community Toolkit: `oaw-trust-kit`

The `packages/oaw-trust-kit/` directory is a standalone, zero-dependency ESM package compatible with modern browsers and Node.js 22+:

```js
import { generateSigningIdentity, signEnvelope, verifyEnvelope } from "./packages/oaw-trust-kit/crypto-receipt.js";
import { DEFAULT_POLICY, evaluateQuotePolicy, checkPriceDrift } from "./packages/oaw-trust-kit/policy-guard.js";
import { buildQuoteComparisonPresentation } from "./packages/oaw-trust-kit/cruse-builders.js";
import "./packages/oaw-trust-kit/trust-inspector.js";

const identity = await generateSigningIdentity("nordgrid-compute");
const signedQuote = await signEnvelope(quotePayload, identity);
const verdict = await verifyEnvelope(signedQuote); // { ok: true, keyFingerprint, intentHashSha256 }

const drift = checkPriceDrift(signedQuote.totalCents, signedQuote.totalCents); // { ok: true, deltaCents: 0 }
const policyFit = evaluateQuotePolicy(signedQuote, DEFAULT_POLICY, { passed: true });
const presentation = buildQuoteComparisonPresentation([signedQuote], [policyFit]);
```

Drop `<oaw-trust-inspector>` into any Open Agentic Web page to display live protocol trust badges and interactive ECDSA verification:

```html
<script type="module" src="./kit/trust-inspector.js"></script>
<oaw-trust-inspector
  manifest-url="./agent-manifest.json"
  agent-card-url="./.well-known/agent-card.json"
  nanda-url="./.well-known/nanda-agent.json">
</oaw-trust-inspector>
```

See [packages/oaw-trust-kit/README.md](./packages/oaw-trust-kit/README.md) for complete API documentation.

---

## Getting Started

### Prerequisites

- **Node.js >= 22.0.0** (native ESM, `node:test`, and WebCrypto `globalThis.crypto.subtle`; zero external npm packages required).
- An Open Agentic Web reference runtime checkout pointed to by `OAW_UPSTREAM_DIR` (defaults to `/tmp/oaw-upstream-ref`, or pass `--runtime-src` and `--builder` directly).

### 1. Build Networks & Sync Runtime / Toolkit

Copies the browser runtime and `oaw-trust-kit` modules into each site and compiles `.hocon` sources into `.network.json`, `agent-mcp.json`, `.well-known/nsdeploy*.json`, and `bridge/action-bridge.html`:

```bash
npm run build
```

You can override upstream paths explicitly:

```bash
node scripts/build-networks.mjs \
  --runtime-src /path/to/agentify-website/runtime \
  --builder /path/to/agentify-website/scripts/build_network.mjs
```

### 2. Serve All Three Independent Local Origins

Starts three independent HTTP servers with CORS headers on public discovery/network artifacts and strict CSP on `/runtime/sandbox-worker.js`:

```bash
npm run serve:local
```

Local origins:
- Desk: `http://127.0.0.1:8080/`
- NordGrid Compute: `http://localhost:8081/`
- Helios EcoAudit: `http://[::1]:8083/`

Customize base port if needed:

```bash
node scripts/serve-all.mjs --port-base 9080
```

### 3. Run Automated Tests & Conformance Verification

```bash
# Run unit tests for oaw-trust-kit, policy guard, CRUSE builders, and domain logic
npm test

# Run browser & protocol conformance verification against the 3 local origins
npm run verify:conformance
```

### 4. Build Multi-Origin Static Production Deployment

Rewrites local loopback origins to production HTTPS hosts, recompiles each network with HTTPS peer URLs, strips `.hocon` source files, and generates static-host `_headers` (CORS `*` for public discovery files and CSP for `/runtime/sandbox-worker.js`):

```bash
npm run build:deploy
```

Or specify custom HTTPS hosts and output directory:

```bash
node scripts/build-deployment.mjs \
  --out dist \
  --desk-host desk.verimesh.example \
  --nordgrid-host nordgrid.verimesh.example \
  --helios-host helios.verimesh.example
```

To validate a production build in a temporary directory without leaving build artifacts behind:

```bash
node scripts/build-deployment.mjs --check-only
```

To build the unified GitHub Pages HTTPS bundle (serving `/`, `/nordgrid/`, and `/helios/` with `.nojekyll` so `.well-known/*` discovery files remain accessible):

```bash
npm run build:gh-pages
```

---

## Repository Structure

```text
.
├── contracts/
│   ├── architecture-baseline.md    # Frozen SRS / HLD / LLD architecture baseline
│   ├── rtm.md                      # Bidirectional requirements traceability matrix
│   └── schemas/                    # JSON Schema (draft 2020-12) for quotes, receipts & policies
├── packages/
│   └── oaw-trust-kit/              # Zero-dependency WebCrypto, policy, CRUSE & inspector SDK
├── scripts/
│   ├── build-networks.mjs          # Sync runtime + trust-kit & compile .hocon networks
│   ├── build-deployment.mjs        # Multi-origin HTTPS static deployment packager
│   ├── build-gh-pages.mjs          # Unified GitHub Pages HTTPS 3-site bundle builder
│   └── serve-all.mjs               # Local 3-origin HTTP server with CORS & worker CSP
├── sites/
│   ├── verimesh-desk/              # Origin 1: Buyer procurement & settlement desk
│   ├── nordgrid-compute/           # Origin 2: Zero-carbon compute exchange
│   └── helios-ecoaudit/            # Origin 3: Fallback compute & independent EcoAudit escrow
└── tests/
    ├── trust-kit.test.mjs          # CRUSE, WebCrypto ECDSA, policy guard & drift unit tests
    ├── settlement-and-quotes.test.mjs
    └── conformance-runner.mjs
```

---

## License

Licensed under the [Apache License, Version 2.0](./LICENSE).
