import { existsSync, unlinkSync } from "node:fs";
import { connect, createServer } from "node:net";
import { resolve } from "node:path";
import { loadLspServers, loadMcpServers, findRoot, lspServerForFile } from "./config.js";
import { socketPath } from "./client.js";
import { openLog, removeLog } from "./log.js";
import { connectMcp } from "./mcp.js";
import { formatDiagnostics, LspServer } from "./lsp.js";

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const [sessionId, rootDir] = process.argv.slice(2);
const path = socketPath(sessionId);
openLog(sessionId);
const lspConfigs = loadLspServers(rootDir);
const mcpConfigs = loadMcpServers(rootDir);

// Started servers keyed by name and root; the promise is stored so parallel requests share one start.
const lspServers = new Map();
const mcpClients = new Map();

// Drops a server from its cache when it fails, so the next request starts a new one.
function cacheStart(cache, key, started) {
  cache.set(key, started);
  const evict = () => {
    if (cache.get(key) === started) {
      cache.delete(key);
    }
  };
  started.catch(evict);
  return evict;
}

function startLsp(name, config, root) {
  const key = JSON.stringify([name, root]);
  if (!lspServers.has(key)) {
    const server = new LspServer(name, config, root);
    const evict = cacheStart(lspServers, key, server.start().then(() => server));
    server.process.once("exit", evict);
  }
  return lspServers.get(key);
}

function startMcp(name) {
  if (!mcpClients.has(name)) {
    const config = mcpConfigs[name];
    if (!config) {
      throw new Error(`no MCP server named ${name}`);
    }
    cacheStart(mcpClients, name, connectMcp(name, config, rootDir));
  }
  return mcpClients.get(name);
}

async function shutdown() {
  server.close();
  const lsps = [...lspServers.values()].map(async (s) => (await s).stop());
  const mcps = [...mcpClients.values()].map(async (c) => (await c).close());
  await Promise.allSettled([...lsps, ...mcps]);
  await removeLog();
  process.exit(0);
}

const handlers = {
  ping: () => ({ sessionId, rootDir }),
  async diagnostics({ path: file }) {
    const absolute = resolve(rootDir, file);
    const match = lspServerForFile(lspConfigs, absolute);
    if (!match) {
      return null;
    }
    const lsp = await startLsp(
      match.serverName,
      match.server,
      findRoot(match.server, absolute, rootDir),
    );
    const diagnostics = await lsp.diagnostics(absolute, match.languageId);
    return formatDiagnostics(match.serverName, absolute, diagnostics);
  },
  async mcp({ server: name, tool, args = {} }) {
    const client = await startMcp(name);
    return client.callTool({ name: tool, arguments: args });
  },
  async mcpTools({ server: name }) {
    const client = await startMcp(name);
    return (await client.listTools()).tools.map(({ name: tool, description }) => ({
      tool,
      description,
    }));
  },
  shutdown: () => {
    setImmediate(shutdown);
    return "shutting down";
  },
};

// Covers a CLI that dies without sending sessionEnd.
let idleTimer;
function resetIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(shutdown, IDLE_TIMEOUT_MS);
}

const server = createServer((socket) => {
  resetIdleTimer();
  let buffer = "";
  socket.on("data", async (chunk) => {
    buffer += chunk;
    const newline = buffer.indexOf("\n");
    if (newline < 0) {
      return;
    }
    const message = JSON.parse(buffer.slice(0, newline));
    try {
      const handler = handlers[message.op];
      if (!handler) {
        throw new Error(`unknown op ${message.op}`);
      }
      socket.end(JSON.stringify({ result: await handler(message) }));
    } catch (error) {
      socket.end(JSON.stringify({ error: String(error?.message ?? error) }));
    }
  });
});

// A socket file left by a crashed broker refuses connections; remove it so listen works.
function listen() {
  server.listen(path);
}
server.on("error", (error) => {
  if (error.code !== "EADDRINUSE") {
    throw error;
  }
  const probe = connect(path);
  probe.on("connect", () => process.exit(0));
  probe.on("error", () => {
    if (existsSync(path)) {
      unlinkSync(path);
    }
    listen();
  });
});
listen();
resetIdleTimer();
process.on("SIGTERM", shutdown);
