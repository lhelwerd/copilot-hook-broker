import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { logPath, openLog, removeLog } from "../src/log.js";
import { configurationSection, formatDiagnostics, LspServer } from "../src/lsp.js";

const yamlls = fileURLToPath(
  new URL("../node_modules/.bin/yaml-language-server", import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), "hook-broker-lsp-"));
const file = join(dir, "list.yaml");

async function withYamlls(settings, check) {
  const server = new LspServer("yamlls", { command: yamlls, args: ["--stdio"], settings }, dir);
  await server.start();
  try {
    await check(server);
  } finally {
    await server.stop();
  }
}

describe("LspServer with yaml-language-server", () => {
  before(() => {
    process.env.XDG_STATE_HOME = join(dir, "state");
    openLog("test");
  });

  it("rejects start when the command is missing", async () => {
    const server = new LspServer("missing", { command: join(dir, "no-such-server") }, dir);
    await assert.rejects(server.start(), { code: "ENOENT" });
  });

  it("gives parallel checks of one file the same diagnostics", async () => {
    writeFileSync(file, "items: [a, b\n");
    await withYamlls(undefined, async (server) => {
      const [first, second] = await Promise.all([
        server.diagnostics(file, "yaml"),
        server.diagnostics(file, "yaml"),
      ]);
      assert.ok(first.length > 0);
      assert.deepEqual(first, second);
    });
  });
  it("reports push diagnostics, also after a change", async () => {
    writeFileSync(file, "items: [a, b\n");
    await withYamlls(undefined, async (server) => {
      assert.equal(server.pullDiagnostics, false);
      const broken = await server.diagnostics(file, "yaml");
      assert.ok(broken.length > 0);
      assert.deepEqual(await server.diagnostics(file, "yaml"), broken);

      writeFileSync(file, "items: [a, b]\n");
      assert.deepEqual(await server.diagnostics(file, "yaml"), []);
    });
  });

  it("logs the server's stderr until the log is removed", async () => {
    writeFileSync(file, "items: [a, b]\n");
    const server = new LspServer(
      "wrapped",
      { bash: `echo started >&2; exec ${yamlls} --stdio` },
      dir,
    );
    await server.start();
    try {
      await server.diagnostics(file, "yaml");
    } finally {
      await server.stop();
    }
    assert.match(readFileSync(logPath("test"), "utf8"), /\[wrapped\] \[stderr\] started\n/);
    await removeLog();
    assert.equal(existsSync(logPath("test")), false);
  });

  it("answers workspace/configuration from settings", async () => {
    writeFileSync(file, "items: [a, b\n");
    await withYamlls({ yaml: { validate: false } }, async (server) => {
      assert.deepEqual(await server.diagnostics(file, "yaml"), []);
    });
  });
});

describe("formatDiagnostics", () => {
  it("tells apart no report and an empty report", () => {
    assert.equal(formatDiagnostics("s", "/f", null), "s: no diagnostics received for /f");
    assert.equal(formatDiagnostics("s", "/f", []), "s: no diagnostics for /f");
  });

  it("lists diagnostics with 1-based positions, severity and code", () => {
    const range = { start: { line: 2, character: 4 } };
    assert.equal(
      formatDiagnostics("s", "/f", [
        { range, severity: 2, message: "unused", code: "W1" },
        { range, message: "broken" },
      ]),
      "s diagnostics:\n/f:3:5 warning: unused (W1)\n/f:3:5 error: broken",
    );
  });
});

describe("configurationSection", () => {
  after(() => rmSync(dir, { recursive: true, force: true }));
  const settings = { python: { analysis: { typeCheckingMode: "standard" } } };

  it("returns all settings without a section", () => {
    assert.equal(configurationSection(settings, undefined), settings);
    assert.equal(configurationSection(undefined, undefined), null);
  });

  it("walks a dotted section", () => {
    assert.deepEqual(configurationSection(settings, "python.analysis"), {
      typeCheckingMode: "standard",
    });
  });

  it("returns null for unknown sections", () => {
    assert.equal(configurationSection(settings, "python.linting"), null);
    assert.equal(configurationSection(settings, "python.analysis.typeCheckingMode.x"), null);
    assert.equal(configurationSection(undefined, "python"), null);
  });
});
