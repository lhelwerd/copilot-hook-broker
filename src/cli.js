// Manual access to a session's broker, e.g. for MCP tools the CLI can't use:
//   node src/cli.js <sessionId> <cwd> mcpTools <server>
//   node src/cli.js <sessionId> <cwd> mcp <server> <tool> '<json args>'
//   node src/cli.js <sessionId> <cwd> diagnostics <path>
import { ensureBroker, request } from "./client.js";

const [sessionId, cwd, op, ...rest] = process.argv.slice(2);
const messages = {
  mcpTools: ([server]) => ({ server }),
  mcp: ([server, tool, args = "{}"]) => ({ server, tool, args: JSON.parse(args) }),
  diagnostics: ([path]) => ({ path }),
  shutdown: () => ({}),
};
if (!messages[op]) {
  console.error(`usage: cli.js <sessionId> <cwd> ${Object.keys(messages).join("|")} ...`);
  process.exit(2);
}
await ensureBroker(sessionId, cwd);
const result = await request(sessionId, { op, ...messages[op](rest) });
console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
