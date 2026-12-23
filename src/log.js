import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

let stream;
let path;

export function logPath(sessionId) {
  const state = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(state, "copilot-hook-broker", `${sessionId}.log`);
}

export function openLog(sessionId) {
  path = logPath(sessionId);
  mkdirSync(dirname(path), { recursive: true });
  stream = createWriteStream(path, { flags: "a" });
}

export function log(serverName, source, text) {
  stream?.write(`[${new Date().toISOString()}] [${serverName}] [${source}] ${text}\n`);
}

export async function removeLog() {
  if (!stream) {
    return;
  }
  await new Promise((resolve) => stream.end(resolve));
  stream = undefined;
  rmSync(path, { force: true });
}
