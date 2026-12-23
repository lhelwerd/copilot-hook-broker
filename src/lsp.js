import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import rpc from "vscode-jsonrpc/node";
import { log } from "./log.js";

// How long push-only servers get to publish, and how long to wait for more
// publishes after the first one for the same document.
const PUSH_TIMEOUT_MS = 20000;
const PUSH_QUIET_MS = 500;
const STOP_TIMEOUT_MS = 2000;

const SEVERITY = ["", "error", "warning", "info", "hint"];
const MESSAGE_TYPE = ["", "error", "warning", "info", "log", "debug"];

// Walks a dotted section such as "python.analysis" through the settings, like Neovim;
// unknown sections get null.
export function configurationSection(settings, section) {
  if (!section) {
    return settings ?? null;
  }
  let value = settings;
  for (const key of section.split(".")) {
    if (value === null || typeof value !== "object" || !(key in value)) {
      return null;
    }
    value = value[key];
  }
  return value;
}

export class LspServer {
  constructor(name, config, rootDir) {
    this.name = name;
    this.config = config;
    this.rootDir = rootDir;
    this.documents = new Map();
    // Per document URI, the callbacks of checks waiting for a push.
    this.waiters = new Map();
    // Per document URI, the callback awaiting the empty publish that a close causes.
    this.closing = new Map();
    // Per document URI, the last close and reopen, so parallel checks sync in turn.
    this.syncs = new Map();
    // Unknown until the first close; some servers publish nothing on close.
    this.publishesOnClose = undefined;
  }

  async start() {
    const { command, args = [], env = {}, cwd, bash } = this.config;
    const options = { cwd: cwd ?? this.rootDir, env: { ...process.env, ...env } };
    this.process = bash
      ? spawn("bash", ["-c", bash], options)
      : spawn(command, args, options);
    // Without a listener, a missing command would crash the broker.
    const failed = new Promise((_, reject) => this.process.once("error", reject));
    createInterface({ input: this.process.stderr }).on("line", (line) =>
      log(this.name, "stderr", line),
    );
    this.connection = rpc.createMessageConnection(
      new rpc.StreamMessageReader(this.process.stdout),
      new rpc.StreamMessageWriter(this.process.stdin),
    );
    this.connection.onRequest((method, params) =>
      method === "workspace/configuration"
        ? params.items.map((item) => configurationSection(this.config.settings, item.section))
        : null,
    );
    for (const [method, kind] of [["window/logMessage", "log"], ["window/showMessage", "show"]]) {
      this.connection.onNotification(method, ({ type, message }) =>
        log(this.name, `${kind}:${MESSAGE_TYPE[type] ?? type}`, message),
      );
    }
    this.connection.onNotification("textDocument/publishDiagnostics", (params) => {
      const closed = this.closing.get(params.uri);
      if (closed) {
        closed();
        return;
      }
      // A publish for an older version would report fixed problems as current.
      if (params.version !== undefined && params.version < this.documents.get(params.uri)) {
        return;
      }
      for (const waiter of this.waiters.get(params.uri) ?? []) {
        waiter(params.diagnostics);
      }
    });
    this.connection.listen();

    const rootUri = pathToFileURL(this.rootDir).href;
    const result = await Promise.race([
      failed,
      this.connection.sendRequest("initialize", {
        processId: process.pid,
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: this.name }],
        initializationOptions: this.config.initializationOptions,
        capabilities: {
          workspace: { configuration: true, workspaceFolders: true },
          textDocument: {
            synchronization: { dynamicRegistration: false },
            publishDiagnostics: { versionSupport: true },
            diagnostic: { dynamicRegistration: false },
          },
        },
      }),
    ]);
    this.pullDiagnostics = Boolean(result.capabilities.diagnosticProvider);
    this.connection.sendNotification("initialized", {});
    if (this.config.settings) {
      this.connection.sendNotification("workspace/didChangeConfiguration", {
        settings: this.config.settings,
      });
    }
  }

  async diagnostics(path, languageId) {
    const uri = pathToFileURL(path).href;
    const synced = (this.syncs.get(uri) ?? Promise.resolve()).then(() =>
      this.sync(uri, path, languageId),
    );
    this.syncs.set(uri, synced.catch(() => {}));
    const { pushed } = await synced;
    if (pushed) {
      return pushed;
    }
    const report = await this.connection.sendRequest("textDocument/diagnostic", {
      textDocument: { uri },
    });
    return report.items ?? [];
  }

  // Push servers may stay silent when a file's diagnostics don't change (typescript-language-server
  // does), so a recheck closes and reopens the document instead of sending didChange.
  async sync(uri, path, languageId) {
    const text = readFileSync(path, "utf8");
    const reopen = this.documents.has(uri) && !this.pullDiagnostics;
    if (reopen) {
      await this.close(uri);
    }
    // Register the push listener before opening, so a fast publish isn't missed.
    const pushed = this.pullDiagnostics ? null : this.waitForPush(uri);

    const version = (this.documents.get(uri) ?? 0) + 1;
    this.documents.set(uri, version);
    if (version === 1 || reopen) {
      this.connection.sendNotification("textDocument/didOpen", {
        textDocument: { uri, languageId, version, text },
      });
    } else {
      this.connection.sendNotification("textDocument/didChange", {
        textDocument: { uri, version },
        contentChanges: [{ text }],
      });
    }
    return { pushed };
  }

  // Waits for the empty publish of the close, so it isn't taken as the reopened file's result.
  async close(uri) {
    const closed =
      this.publishesOnClose === false
        ? null
        : new Promise((resolve) => {
            const timeout = setTimeout(() => resolve(false), PUSH_QUIET_MS);
            this.closing.set(uri, () => {
              clearTimeout(timeout);
              resolve(true);
            });
          });
    this.connection.sendNotification("textDocument/didClose", { textDocument: { uri } });
    if (!closed) {
      return;
    }
    const published = await closed;
    this.closing.delete(uri);
    this.publishesOnClose ??= published;
  }

  waitForPush(uri) {
    return new Promise((resolve) => {
      let latest = null;
      let quiet;
      const waiters = this.waiters.get(uri) ?? new Set();
      this.waiters.set(uri, waiters);
      const waiter = (diagnostics) => {
        latest = diagnostics;
        clearTimeout(quiet);
        quiet = setTimeout(done, PUSH_QUIET_MS);
      };
      const done = () => {
        clearTimeout(timeout);
        clearTimeout(quiet);
        waiters.delete(waiter);
        if (waiters.size === 0) {
          this.waiters.delete(uri);
        }
        resolve(latest);
      };
      const timeout = setTimeout(done, PUSH_TIMEOUT_MS);
      waiters.add(waiter);
    });
  }

  async stop() {
    try {
      // A hanging server would otherwise keep the broker from exiting.
      await Promise.race([
        this.connection.sendRequest("shutdown"),
        new Promise((_, reject) => setTimeout(() => reject(new Error("shutdown timed out")), STOP_TIMEOUT_MS)),
      ]);
      // Wait for the write, so killing the process doesn't hit a closed pipe.
      await this.connection.sendNotification("exit");
    } finally {
      this.connection.dispose();
      this.process.kill();
    }
  }
}

export function formatDiagnostics(serverName, path, diagnostics) {
  if (diagnostics === null) {
    return `${serverName}: no diagnostics received for ${path}`;
  }
  if (diagnostics.length === 0) {
    return `${serverName}: no diagnostics for ${path}`;
  }
  const lines = diagnostics.map(({ range, severity, message, code }) => {
    const { line, character } = range.start;
    const rule = code === undefined ? "" : ` (${code})`;
    return `${path}:${line + 1}:${character + 1} ${SEVERITY[severity ?? 1]}: ${message}${rule}`;
  });
  return [`${serverName} diagnostics:`, ...lines].join("\n");
}
