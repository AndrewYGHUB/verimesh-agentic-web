/**
 * Zero-dependency WebCrypto ECDSA P-256 signing & offline verification module.
 * Works identically in modern browsers and Node.js >= 22 (ESM).
 */

const SIGNATURE_FIELDS = new Set([
  "intentHashSha256",
  "signatureAlg",
  "signatureB64",
  "keyFingerprint",
  "publicKeyJwk",
]);

const SIGNATURE_ALG = "ECDSA-P256-SHA256";
const ECDSA_KEY_PARAMS = { name: "ECDSA", namedCurve: "P-256" };
const ECDSA_SIGN_PARAMS = { name: "ECDSA", hash: { name: "SHA-256" } };

const memoryIdentityCache = new Map();
const textEncoder = new TextEncoder();

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API is unavailable in this runtime.");
  }
  return subtle;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeForCanonical(value) {
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined || typeof item === "function" || typeof item === "symbol" ? null : normalizeForCanonical(item)));
  }
  if (typeof value === "object") {
    if (typeof value.toJSON === "function") {
      return normalizeForCanonical(value.toJSON());
    }
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const prop = value[key];
      if (prop === undefined || typeof prop === "function" || typeof prop === "symbol") {
        continue;
      }
      sorted[key] = normalizeForCanonical(prop);
    }
    return sorted;
  }
  return null;
}

/**
 * Deterministic canonical JSON serializer with recursively sorted object keys.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  return JSON.stringify(normalizeForCanonical(value));
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (typeof input === "string") {
    return textEncoder.encode(input);
  }
  return textEncoder.encode(canonicalJson(input));
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function bytesToBase64(bytes) {
  if (typeof globalThis.btoa === "function") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return globalThis.btoa(binary);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  throw new Error("Base64 encoding is unavailable in this runtime.");
}

function base64ToBytes(b64) {
  if (typeof b64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    throw new Error("Malformed base64 signature encoding.");
  }
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  throw new Error("Base64 decoding is unavailable in this runtime.");
}

/**
 * Compute lowercase hexadecimal SHA-256 digest using WebCrypto.
 *
 * @param {string | Uint8Array | ArrayBuffer | object} input
 * @returns {Promise<string>}
 */
export async function sha256Hex(input) {
  const subtle = getSubtle();
  const digest = await subtle.digest("SHA-256", toBytes(input));
  return bytesToHex(new Uint8Array(digest));
}

function sanitizePublicJwk(jwk) {
  return {
    crv: jwk.crv,
    ext: true,
    key_ops: ["verify"],
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  };
}

async function computeKeyFingerprint(publicKeyJwk) {
  return (await sha256Hex(canonicalJson(publicKeyJwk))).slice(0, 32);
}

/**
 * Generate a fresh ECDSA P-256 signing identity with deterministic 32-hex key fingerprint.
 *
 * @param {string} [label="oaw-site-signer"]
 * @returns {Promise<object>}
 */
export async function generateSigningIdentity(label = "oaw-site-signer") {
  const subtle = getSubtle();
  const keyPair = await subtle.generateKey(ECDSA_KEY_PARAMS, true, ["sign", "verify"]);
  const rawPublicJwk = await subtle.exportKey("jwk", keyPair.publicKey);
  const privateKeyJwk = await subtle.exportKey("jwk", keyPair.privateKey);
  const publicKeyJwk = sanitizePublicJwk(rawPublicJwk);
  const keyFingerprint = await computeKeyFingerprint(publicKeyJwk);

  return {
    label: String(label || "oaw-site-signer"),
    alg: SIGNATURE_ALG,
    createdAt: new Date().toISOString(),
    keyFingerprint,
    publicKeyJwk,
    privateKeyJwk,
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
  };
}

async function hydrateIdentity(stored, fallbackLabel) {
  const subtle = getSubtle();
  if (!isPlainObject(stored) || !isPlainObject(stored.publicKeyJwk) || !isPlainObject(stored.privateKeyJwk)) {
    return null;
  }
  const publicKeyJwk = sanitizePublicJwk(stored.publicKeyJwk);
  const [publicKey, privateKey] = await Promise.all([
    subtle.importKey("jwk", publicKeyJwk, ECDSA_KEY_PARAMS, true, ["verify"]),
    subtle.importKey("jwk", stored.privateKeyJwk, ECDSA_KEY_PARAMS, true, ["sign"]),
  ]);
  const keyFingerprint = await computeKeyFingerprint(publicKeyJwk);
  return {
    label: String(stored.label || fallbackLabel || "oaw-site-signer"),
    alg: SIGNATURE_ALG,
    createdAt: typeof stored.createdAt === "string" ? stored.createdAt : new Date().toISOString(),
    keyFingerprint,
    publicKeyJwk,
    privateKeyJwk: stored.privateKeyJwk,
    publicKey,
    privateKey,
  };
}

function getBrowserLocalStorage() {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStorage(key) {
  try {
    const storage = getBrowserLocalStorage();
    if (storage) {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }
  } catch {
    // Fallback to in-memory cache when storage is restricted.
  }
  return memoryIdentityCache.get(key) ?? null;
}

function writeStorage(key, value) {
  try {
    const storage = getBrowserLocalStorage();
    if (storage) {
      storage.setItem(key, JSON.stringify(value));
      return;
    }
  } catch {
    // Fallback to in-memory cache when storage is restricted.
  }
  memoryIdentityCache.set(key, value);
}

/**
 * Load an existing site signing identity from localStorage (or process cache in Node),
 * or generate and persist a new ECDSA P-256 identity.
 *
 * @param {string} [storageKey="oaw_trust_kit_identity_v1"]
 * @param {string} [label="oaw-site-signer"]
 * @returns {Promise<object>}
 */
export async function getOrCreateSiteIdentity(
  storageKey = "oaw_trust_kit_identity_v1",
  label = "oaw-site-signer",
) {
  const key = String(storageKey || "oaw_trust_kit_identity_v1");
  const existing = readStorage(key);
  if (existing) {
    try {
      const hydrated = await hydrateIdentity(existing, label);
      if (hydrated) return hydrated;
    } catch {
      // Regenerate below if stored key material is corrupt.
    }
  }

  const created = await generateSigningIdentity(label);
  writeStorage(key, {
    label: created.label,
    alg: created.alg,
    createdAt: created.createdAt,
    keyFingerprint: created.keyFingerprint,
    publicKeyJwk: created.publicKeyJwk,
    privateKeyJwk: created.privateKeyJwk,
  });
  return created;
}

function stripSignatureFields(payload) {
  const clean = {};
  for (const [k, v] of Object.entries(payload)) {
    if (!SIGNATURE_FIELDS.has(k) && v !== undefined) {
      clean[k] = v;
    }
  }
  return clean;
}

/**
 * Sign a payload object with ECDSA P-256 + SHA-256 and return a verifiable envelope.
 * Adds only the 5 standard cryptographic fields so strict schemas (additionalProperties: false) pass.
 *
 * @param {object} payload
 * @param {object} identity
 * @returns {Promise<object>}
 */
export async function signEnvelope(payload, identity) {
  if (!isPlainObject(payload)) {
    throw new TypeError("signEnvelope requires a plain object payload.");
  }
  if (!isPlainObject(identity) || !isPlainObject(identity.publicKeyJwk)) {
    throw new TypeError("signEnvelope requires an identity with publicKeyJwk and privateKey/privateKeyJwk.");
  }

  const subtle = getSubtle();
  let privateKey = identity.privateKey;
  if (!privateKey) {
    if (!isPlainObject(identity.privateKeyJwk)) {
      throw new TypeError("Identity is missing both privateKey and privateKeyJwk.");
    }
    privateKey = await subtle.importKey("jwk", identity.privateKeyJwk, ECDSA_KEY_PARAMS, false, ["sign"]);
  }

  const cleanPayload = stripSignatureFields(payload);
  const canonical = canonicalJson(cleanPayload);
  const intentHashSha256 = await sha256Hex(canonical);
  const publicKeyJwk = structuredClone(identity.publicKeyJwk);
  const keyFingerprint = await computeKeyFingerprint(publicKeyJwk);

  const signatureBuffer = await subtle.sign(
    ECDSA_SIGN_PARAMS,
    privateKey,
    textEncoder.encode(canonical),
  );
  const signatureB64 = bytesToBase64(new Uint8Array(signatureBuffer));

  return {
    ...cleanPayload,
    intentHashSha256,
    signatureAlg: SIGNATURE_ALG,
    signatureB64,
    keyFingerprint,
    publicKeyJwk,
  };
}

/**
 * Verify a signed quote or verifiable receipt envelope offline using WebCrypto ECDSA P-256.
 * Modifying any field by 1 byte fails either the intent digest, fingerprint, or ECDSA signature check.
 *
 * @param {object} envelope
 * @returns {Promise<{ok: boolean, reason?: string, keyFingerprint?: string, intentHashSha256?: string, algorithm?: string}>}
 */
export async function verifyEnvelope(envelope) {
  if (!isPlainObject(envelope)) {
    return { ok: false, reason: "Envelope must be a non-null JSON object." };
  }
  if (envelope.signatureAlg !== SIGNATURE_ALG) {
    return {
      ok: false,
      reason: `Unsupported signatureAlg "${String(envelope.signatureAlg ?? "")}"; expected "${SIGNATURE_ALG}".`,
    };
  }
  if (typeof envelope.intentHashSha256 !== "string" || !/^[a-f0-9]{64}$/.test(envelope.intentHashSha256)) {
    return { ok: false, reason: "Missing or malformed intentHashSha256." };
  }
  if (typeof envelope.keyFingerprint !== "string" || !/^[a-f0-9]{16,64}$/.test(envelope.keyFingerprint)) {
    return { ok: false, reason: "Missing or malformed keyFingerprint." };
  }
  if (typeof envelope.signatureB64 !== "string" || envelope.signatureB64.length < 40) {
    return { ok: false, reason: "Missing or truncated signatureB64." };
  }

  const jwk = envelope.publicKeyJwk;
  if (
    !isPlainObject(jwk)
    || jwk.kty !== "EC"
    || jwk.crv !== "P-256"
    || typeof jwk.x !== "string"
    || typeof jwk.y !== "string"
  ) {
    return { ok: false, reason: "Invalid ECDSA P-256 publicKeyJwk." };
  }
  if (Object.hasOwn(jwk, "d")) {
    return { ok: false, reason: "publicKeyJwk must not contain private key parameter \"d\"." };
  }

  try {
    const computedFingerprint = await computeKeyFingerprint(jwk);
    if (computedFingerprint !== envelope.keyFingerprint) {
      return {
        ok: false,
        reason: `Key fingerprint mismatch: expected ${envelope.keyFingerprint}, computed ${computedFingerprint}.`,
        keyFingerprint: computedFingerprint,
      };
    }

    const cleanPayload = stripSignatureFields(envelope);
    const canonical = canonicalJson(cleanPayload);
    const computedHash = await sha256Hex(canonical);
    if (computedHash !== envelope.intentHashSha256) {
      return {
        ok: false,
        reason: "Payload intentHashSha256 mismatch (tampered payload).",
        intentHashSha256: computedHash,
        keyFingerprint: computedFingerprint,
      };
    }

    const signatureBytes = base64ToBytes(envelope.signatureB64);
    const subtle = getSubtle();
    const publicKey = await subtle.importKey(
      "jwk",
      sanitizePublicJwk(jwk),
      ECDSA_KEY_PARAMS,
      false,
      ["verify"],
    );
    const valid = await subtle.verify(
      ECDSA_SIGN_PARAMS,
      publicKey,
      signatureBytes,
      textEncoder.encode(canonical),
    );
    if (!valid) {
      return {
        ok: false,
        reason: "ECDSA P-256 cryptographic signature verification failed.",
        intentHashSha256: computedHash,
        keyFingerprint: computedFingerprint,
      };
    }

    return {
      ok: true,
      algorithm: SIGNATURE_ALG,
      keyFingerprint: computedFingerprint,
      intentHashSha256: computedHash,
    };
  } catch (error) {
    return {
      ok: false,
      reason: `Verification error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
