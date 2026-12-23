import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

// Outside /tmp, which isExcluded skips.
const base = mkdtempSync(join(homedir(), ".hook-broker-test-"));
process.env.COPILOT_HOME = join(base, "copilot");
const { findRoot, isExcluded, loadLspServers, loadMcpServers, lspServerForFile } = await import(
  "../src/config.js"
);

function writeJson(path, data) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

describe("loadLspServers", () => {
  before(() => {
    writeJson(join(base, "copilot", "lsp-config.json"), {
      lspServers: {
        pyright: { command: "pyright", fileExtensions: { ".py": "python" } },
        bashls: { command: "bashls", fileExtensions: { ".sh": "shellscript" } },
        yamlls: { disabled: true },
      },
    });
    writeJson(join(base, "copilot", "extra-lsp-config.json"), {
      lspServers: {
        pyright: { command: "uv", args: ["run", "pyright"], rootMarkers: ["pyproject.toml"] },
        ruff: { command: "ruff", args: ["server"], fileExtensions: { ".py": "python" } },
      },
    });
    mkdirSync(join(base, "repo", ".git"), { recursive: true });
    writeJson(join(base, "repo", ".github", "lsp.json"), {
      lspServers: { bashls: { disabled: true }, pyright: { command: "basedpyright" } },
    });
  });

  it("merges extra fields over the CLI config", () => {
    const servers = loadLspServers(base);
    assert.deepEqual(servers.pyright, {
      command: "uv",
      args: ["run", "pyright"],
      fileExtensions: { ".py": "python" },
      rootMarkers: ["pyproject.toml"],
    });
    assert.equal(servers.ruff.command, "ruff");
  });

  it("drops servers disabled in the global config", () => {
    assert.equal(loadLspServers(base).yamlls, undefined);
  });

  it("lets the project config disable a server", () => {
    const servers = loadLspServers(join(base, "repo"));
    assert.equal(servers.bashls, undefined);
    assert.ok(servers.pyright);
  });

  it("merges project entries, keeping extra fields", () => {
    const { pyright } = loadLspServers(join(base, "repo"));
    assert.equal(pyright.command, "basedpyright");
    assert.deepEqual(pyright.rootMarkers, ["pyproject.toml"]);
  });
});

describe("lspServerForFile", () => {
  it("matches by extension and returns the language ID", () => {
    const servers = { bashls: { fileExtensions: { ".sh": "shellscript" } } };
    assert.deepEqual(lspServerForFile(servers, "/a/b.sh"), {
      serverName: "bashls",
      server: servers.bashls,
      languageId: "shellscript",
    });
    assert.equal(lspServerForFile(servers, "/a/b.txt"), null);
  });
});

describe("isExcluded", () => {
  it("skips temporary, session state and .idea paths", () => {
    assert.ok(isExcluded("/tmp/check.py"));
    assert.ok(isExcluded(join(base, "copilot", "session-state", "x", "plan.py")));
    assert.ok(isExcluded(join(base, "repo", ".idea", "workspace.py")));
    assert.ok(!isExcluded(join(base, "repo", "main.py")));
  });

  describe("with COPILOT_HOOK_BROKER_EXCLUDE", () => {
    before(() => {
      process.env.COPILOT_HOOK_BROKER_EXCLUDE = `${join(base, "repo")}:`;
    });
    after(() => delete process.env.COPILOT_HOOK_BROKER_EXCLUDE);

    it("replaces all exclusions", () => {
      assert.ok(isExcluded(join(base, "repo", "main.py")));
      assert.ok(!isExcluded("/tmp/check.py"));
      assert.ok(!isExcluded(join(base, "other", ".idea", "workspace.py")));
    });
  });
});

describe("loadMcpServers", () => {
  before(() => {
    writeJson(join(base, "copilot", "mcp-config.json"), {
      mcpServers: { global: { command: "g" }, shared: { command: "global" } },
    });
    mkdirSync(join(base, "mcp", ".git"), { recursive: true });
    writeJson(join(base, "mcp", ".github", "mcp.json"), {
      mcpServers: { shared: { command: "root" } },
    });
    writeJson(join(base, "mcp", "sub", ".mcp.json"), {
      mcpServers: { sub: { command: "sub" } },
    });
    writeJson(join(base, "mcp", "sub", ".github", "mcp.json"), {
      mcpServers: { ignored: { command: "ignored" } },
    });
  });

  it("applies nearer project files last and prefers .mcp.json", () => {
    assert.deepEqual(loadMcpServers(join(base, "mcp", "sub")), {
      global: { command: "g" },
      shared: { command: "root" },
      sub: { command: "sub" },
    });
  });
});

describe("findRoot", () => {
  before(() => {
    mkdirSync(join(base, "repo", "pkg", "src"), { recursive: true });
    writeFileSync(join(base, "repo", "pkg", "pyproject.toml"), "");
  });

  it("uses .git by default", () => {
    assert.equal(findRoot({}, join(base, "repo", "pkg", "src", "a.py"), "/fb"), join(base, "repo"));
  });

  it("uses the server's own root markers", () => {
    const server = { rootMarkers: ["pyproject.toml"] };
    assert.equal(
      findRoot(server, join(base, "repo", "pkg", "src", "a.py"), "/fb"),
      join(base, "repo", "pkg"),
    );
  });

  it("falls back when no marker is found", () => {
    assert.equal(findRoot({ rootMarkers: ["nope"] }, join(base, "a.py"), "/fb"), "/fb");
  });
});

after(() => rmSync(base, { recursive: true, force: true }));
