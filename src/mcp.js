import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

function transportFor(config, rootDir) {
  const { type = config.command ? "local" : "http" } = config;
  if (type === "local" || type === "stdio") {
    return new StdioClientTransport({
      command: config.command,
      args: config.args ?? [],
      env: { ...process.env, ...config.env },
      cwd: config.cwd ?? rootDir,
      stderr: "ignore",
    });
  }
  const requestInit = { headers: config.headers ?? {} };
  return type === "sse"
    ? new SSEClientTransport(new URL(config.url), { requestInit })
    : new StreamableHTTPClientTransport(new URL(config.url), { requestInit });
}

export async function connectMcp(name, config, rootDir) {
  const client = new Client({ name: "copilot-hook-broker", version: "0.0.1" });
  await client.connect(transportFor(config, rootDir));
  return client;
}
