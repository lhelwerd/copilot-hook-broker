import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const brokerPath = join(dirname(fileURLToPath(import.meta.url)), "broker.js");
const STARTUP_TIMEOUT_MS = 5000;

export function socketPath(sessionId) {
  // The CLI's TMPDIR is too deep for the Unix socket path length limit.
  const dir = process.env.XDG_RUNTIME_DIR
    ? join(process.env.XDG_RUNTIME_DIR, "copilot-hook-broker")
    : `/tmp/copilot-hook-broker-${process.getuid()}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, `${sessionId}.sock`);
}

export function request(sessionId, message) {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath(sessionId));
    let data = "";
    socket.on("connect", () => socket.write(`${JSON.stringify(message)}\n`));
    socket.on("data", (chunk) => {
      data += chunk;
    });
    socket.on("end", () => {
      try {
        const reply = JSON.parse(data);
        if (reply.error) {
          reject(new Error(reply.error));
        } else {
          resolve(reply.result);
        }
      } catch (error) {
        reject(error);
      }
    });
    socket.on("error", reject);
  });
}

// Starts the broker for this session unless one already answers on its socket.
export async function ensureBroker(sessionId, cwd) {
  try {
    return await request(sessionId, { op: "ping" });
  } catch {
    spawn(process.execPath, [brokerPath, sessionId, cwd], {
      detached: true,
      stdio: "ignore",
    }).unref();
  }
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (true) {
    try {
      return await request(sessionId, { op: "ping" });
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await setTimeout(100);
    }
  }
}

export async function readPayload() {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return JSON.parse(input);
}
