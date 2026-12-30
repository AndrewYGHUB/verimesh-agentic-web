#!/usr/bin/env node
/**
 * Zero-dependency 3-origin local static HTTP server for VeriMesh.
 *
 * Serves:
 *   - Origin 1: http://127.0.0.1:8080  -> sites/verimesh-desk
 *   - Origin 2: http://localhost:8081  -> sites/nordgrid-compute
 *   - Origin 3: http://[::1]:8083      -> sites/helios-ecoaudit
 *
 * Automatically attaches Access-Control-Allow-Origin: * to public discovery and
 * network artifacts, strict CSP to /runtime/sandbox-worker.js, Cache-Control: no-store,
 * and accurate MIME types. Supports --port-base and graceful SIGINT/SIGTERM shutdown.
 */

import { once } from "node:events";
import { readFile, realpath, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
};

const USAGE = [
  "Usage: node scripts/serve-all.mjs [--port-base 8080] [--root <sites-dir>] [--quiet]",
  "  --port-base <n>  Base port for the 3 origins: +0 (desk), +1 (nordgrid), +3 (helios). Default: 8080.",
  "  --root <dir>     Directory containing verimesh-desk, nordgrid-compute, helios-ecoaudit. Default: ./sites.",
  "  --quiet          Suppress per-request access logs.",
  "  --help           Show this help message.",
].join("\n");

function parseArgs(argv) {
  const options = {
    portBase: 8080,
    root: path.join(REPO_ROOT, "sites"),
    quiet: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--quiet") {
      options.quiet = true;
    } else if (arg === "--port-base" || arg === "--root") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} requires a value.`);
      if (arg === "--port-base") {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65500) {
          throw new Error("--port-base must be an integer between 1024 and 65500.");
        }
        options.portBase = parsed;
      } else {
        options.root = path.resolve(value);
      }
      i += 1;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return options;
}

class OriginStaticHandler {
  constructor(folder, label, quiet = false) {
    this.folder = folder;
    this.label = label;
    this.quiet = quiet;
    this.root = null;
  }

  async init() {
    this.root = await realpath(this.folder);
  }

  inside(target) {
    return target === this.root || target.startsWith(`${this.root}${path.sep}`);
  }

  async resolveFile(decoded) {
    if (decoded.includes("\0")) return null;
    const candidate = path.resolve(this.root, `.${path.sep}${decoded}`);
    if (!this.inside(candidate)) return null;
    try {
      const real = await realpath(candidate);
      return this.inside(real) ? real : null;
    } catch {
      return candidate;
    }
  }

  async publicCorsPaths() {
    const paths = new Set([
      "/agent-manifest.json",
      "/links.json",
      "/agent-mcp.json",
      "/.well-known/agent-card.json",
      "/.well-known/nanda-agent.json",
    ]);
    try {
      const manifest = JSON.parse(await readFile(path.join(this.root, "agent-manifest.json"), "utf8"));
      const networks = Array.isArray(manifest.networks) ? manifest.networks : [];
      for (const entry of networks) {
        const file = entry && typeof entry.hocon === "string" ? entry.hocon : "";
        if (file && !/^[a-z][a-z0-9+.-]*:/i.test(file)) {
          paths.add(`/${file.replace(/^(\.\/|\/)+/, "")}`);
        }
      }
      const protocol = String(manifest.linking?.protocol || "");
      const match = protocol.match(/^([a-z][a-z0-9-]*)-link\/v1$/);
      if (match) {
        paths.add(`/.well-known/${match[1]}.json`);
        paths.add(`/.well-known/${match[1]}-agent.json`);
      }
    } catch {
      // Manifest may not exist yet; default public paths still get CORS.
    }
    return paths;
  }

  async headersFor(urlPath) {
    const headers = {
      "Cache-Control": "no-store",
    };
    const corsPaths = await this.publicCorsPaths();
    if (corsPaths.has(urlPath)) {
      headers["Access-Control-Allow-Origin"] = "*";
    }
    if (urlPath === "/runtime/sandbox-worker.js") {
      headers["Content-Security-Policy"] = WORKER_CSP;
    }
    return headers;
  }

  send(req, res, status, headers, body) {
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ""), "utf8");
    const finalHeaders = {
      "Cache-Control": "no-store",
      ...headers,
      "Content-Length": payload.byteLength,
    };
    res.writeHead(status, finalHeaders);
    res.end(req.method === "HEAD" ? undefined : payload);
  }

  async handle(req, res) {
    try {
      let urlPath = "/";
      try {
        urlPath = new URL(req.url || "/", "http://localhost").pathname;
      } catch {
        this.send(req, res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "Bad Request");
        return;
      }

      if (req.method === "OPTIONS") {
        this.send(req, res, 204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        }, "");
        return;
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        this.send(req, res, 405, { Allow: "GET, HEAD, OPTIONS", "Content-Type": "text/plain; charset=utf-8" }, "Method Not Allowed");
        return;
      }

      let decoded;
      try {
        decoded = decodeURIComponent(urlPath);
      } catch {
        this.send(req, res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "Bad Request");
        return;
      }

      const resolved = await this.resolveFile(decoded);
      if (!resolved) {
        this.send(req, res, 403, { "Content-Type": "text/plain; charset=utf-8" }, "Forbidden");
        return;
      }

      let info;
      try {
        info = await stat(resolved);
      } catch {
        this.send(req, res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "Not Found");
        return;
      }

      let filePath = resolved;
      if (info.isDirectory()) {
        if (!urlPath.endsWith("/")) {
          this.send(req, res, 301, { Location: `${urlPath}/` }, "");
          return;
        }
        filePath = path.join(resolved, "index.html");
      }

      let body;
      try {
        body = await readFile(filePath);
      } catch {
        this.send(req, res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "Not Found");
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const headers = await this.headersFor(urlPath);
      headers["Content-Type"] = MIME_TYPES[ext] || "application/octet-stream";
      this.send(req, res, 200, headers, body);
    } catch (error) {
      if (!res.headersSent) {
        this.send(req, res, 500, { "Content-Type": "text/plain; charset=utf-8" }, `Internal Server Error: ${error.message}`);
      }
    }
  }
}

async function listenSocket(handler, host, port) {
  const server = http.createServer((req, res) => handler.handle(req, res));
  server.listen(port, host);
  await once(server, "listening");
  return server;
}

/**
 * Start all 3 VeriMesh local origins concurrently and return a handle with `urls` and `close()`.
 *
 * @param {{portBase?: number, root?: string, quiet?: boolean}} [options]
 * @returns {Promise<{urls: Record<string, string>, servers: http.Server[], close: () => Promise<void>}>}
 */
export async function startAllServers(options = {}) {
  const portBase = options.portBase ?? 8080;
  const root = options.root ?? path.join(REPO_ROOT, "sites");
  const quiet = options.quiet ?? false;

  const specs = [
    {
      id: "verimesh-desk",
      folder: path.join(root, "verimesh-desk"),
      bindHosts: ["127.0.0.1"],
      displayHost: "127.0.0.1",
      port: portBase,
    },
    {
      id: "nordgrid-compute",
      folder: path.join(root, "nordgrid-compute"),
      // Bind both IPv4 and IPv6 loopback for "localhost" so browsers never hit family mismatch.
      bindHosts: ["127.0.0.1", "::1"],
      displayHost: "localhost",
      port: portBase + 1,
    },
    {
      id: "helios-ecoaudit",
      folder: path.join(root, "helios-ecoaudit"),
      bindHosts: ["::1"],
      displayHost: "[::1]",
      port: portBase + 3,
    },
  ];

  const servers = [];
  const urls = {};

  try {
    for (const spec of specs) {
      const handler = new OriginStaticHandler(spec.folder, spec.id, quiet);
      await handler.init();

      let boundAtLeastOne = false;
      for (const bindHost of spec.bindHosts) {
        try {
          const srv = await listenSocket(handler, bindHost, spec.port);
          servers.push(srv);
          boundAtLeastOne = true;
        } catch (error) {
          if (spec.bindHosts.length > 1 && boundAtLeastOne && (error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT")) {
            continue;
          }
          throw new Error(`Failed to listen for ${spec.id} on ${bindHost}:${spec.port}: ${error.message}`);
        }
      }
      urls[spec.id] = `http://${spec.displayHost}:${spec.port}`;
    }
  } catch (error) {
    await Promise.all(servers.map((srv) => new Promise((resolve) => srv.close(() => resolve()))));
    throw error;
  }

  const close = async () => {
    await Promise.all(
      servers.map((srv) => new Promise((resolve) => {
        srv.close(() => resolve());
        if (typeof srv.closeAllConnections === "function") {
          srv.closeAllConnections();
        }
      })),
    );
  };

  return { urls, servers, close };
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    return 2;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  let running;
  try {
    running = await startAllServers(options);
  } catch (error) {
    console.error(`Could not start VeriMesh local origins: ${error.message}`);
    return 2;
  }

  console.log("VeriMesh 3-origin local servers listening:");
  console.log(`  Origin 1 (verimesh-desk)    : ${running.urls["verimesh-desk"]}/`);
  console.log(`  Origin 2 (nordgrid-compute) : ${running.urls["nordgrid-compute"]}/`);
  console.log(`  Origin 3 (helios-ecoaudit)  : ${running.urls["helios-ecoaudit"]}/`);
  console.log("Press Ctrl+C to stop all servers.");

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}; shutting down VeriMesh servers...`);
    await running.close();
    process.exit(0);
  };

  process.on("SIGINT", () => { void shutdown("SIGINT"); });
  process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
  return 0;
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  const code = await main(process.argv.slice(2));
  if (code !== 0) {
    process.exitCode = code;
  }
}
