import { resolve } from "node:path";
import { ensureBroker, readPayload, request } from "../src/client.js";
import { isExcluded, loadLspServers, lspServerForFile } from "../src/config.js";

const { sessionId, cwd, toolArgs } = await readPayload();
// toolArgs may arrive as an object or as a JSON string.
const args = typeof toolArgs === "string" ? JSON.parse(toolArgs) : toolArgs;
if (!args?.path) {
  process.exit(0);
}
const path = resolve(cwd, args.path);
// Checked here too, so no broker starts for files it would not check.
if (isExcluded(path) || !lspServerForFile(loadLspServers(cwd), path)) {
  process.exit(0);
}

try {
  await ensureBroker(sessionId, cwd);
  const report = await request(sessionId, { op: "diagnostics", path });
  if (report) {
    process.stdout.write(JSON.stringify({ additionalContext: report }));
  }
} catch (error) {
  // A broker failure must not fail the agent's edit.
  process.stderr.write(`copilot-hook-broker: ${error?.message ?? error}\n`);
}
