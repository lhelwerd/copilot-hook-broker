import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parse } from "jsonc-parser";

const copilotHome = process.env.COPILOT_HOME ?? join(homedir(), ".copilot");

// A server's own `rootMarkers` replaces these, like Neovim's root_markers.
const DEFAULT_ROOT_MARKERS = [".git"];
// The CLI points TMPDIR at its own folder under /tmp, so list /tmp as well.
const EXCLUDED_DIRS = [tmpdir(), "/tmp", join(copilotHome, "session-state")];
const EXCLUDED_DIR_NAMES = [".idea"];

function readJsonc(path) {
  if (!existsSync(path)) {
    return {};
  }
  return parse(readFileSync(path, "utf8")) ?? {};
}

function findRepoRoot(cwd) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      return null;
    }
  }
}

// Directories from the repository root down to cwd, so nearer files are applied last.
function dirsRootToCwd(cwd) {
  const target = resolve(cwd);
  const root = findRepoRoot(target) ?? target;
  const parts = relative(root, target).split(sep).filter(Boolean);
  return [root, ...parts.map((_, i) => join(root, ...parts.slice(0, i + 1)))];
}

// extra-lsp-config.json holds broker-only fields (and servers the CLI config leaves out),
// merged field by field over the CLI's lsp-config.json, as are project files after that.
function mergeServers(servers, path) {
  for (const [name, server] of Object.entries(readJsonc(path).lspServers ?? {})) {
    servers[name] = { ...servers[name], ...server };
  }
}

export function loadLspServers(cwd) {
  const servers = {};
  mergeServers(servers, join(copilotHome, "lsp-config.json"));
  mergeServers(servers, join(copilotHome, "extra-lsp-config.json"));
  for (const dir of dirsRootToCwd(cwd)) {
    mergeServers(servers, join(dir, ".github", "lsp.json"));
  }
  for (const [name, server] of Object.entries(servers)) {
    if (server.disabled) {
      delete servers[name];
    }
  }
  return servers;
}

export function loadMcpServers(cwd) {
  const servers = { ...readJsonc(join(copilotHome, "mcp-config.json")).mcpServers };
  for (const dir of dirsRootToCwd(cwd)) {
    // A directory's .github/mcp.json is ignored when it also has a .mcp.json.
    const file = existsSync(join(dir, ".mcp.json"))
      ? join(dir, ".mcp.json")
      : join(dir, ".github", "mcp.json");
    Object.assign(servers, readJsonc(file).mcpServers);
  }
  return servers;
}

export function lspServerForFile(servers, path) {
  const name = path.split(sep).pop();
  for (const [serverName, server] of Object.entries(servers)) {
    for (const [ext, languageId] of Object.entries(server.fileExtensions ?? {})) {
      if (name.endsWith(ext)) {
        return { serverName, server, languageId };
      }
    }
  }
  return null;
}

export function isExcluded(path) {
  // COPILOT_HOOK_BROKER_EXCLUDE (colon-separated) replaces all exclusions, e.g. to try out files in /tmp.
  const override = process.env.COPILOT_HOOK_BROKER_EXCLUDE;
  const dirs = override?.split(":").filter(Boolean).map((dir) => resolve(dir)) ?? EXCLUDED_DIRS;
  const names = override === undefined ? EXCLUDED_DIR_NAMES : [];
  const absolute = resolve(path);
  if (absolute.split(sep).some((part) => names.includes(part))) {
    return true;
  }
  return dirs.some((dir) => absolute.startsWith(dir + sep));
}

// Nearest directory above the file that holds one of the server's root markers.
export function findRoot(server, path, fallback) {
  const markers = server.rootMarkers ?? DEFAULT_ROOT_MARKERS;
  for (let dir = dirname(resolve(path)); ; dir = dirname(dir)) {
    if (markers.some((marker) => existsSync(join(dir, marker)))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      return fallback;
    }
  }
}
