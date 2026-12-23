import { readPayload, request } from "../src/client.js";

const { sessionId } = await readPayload();
await request(sessionId, { op: "shutdown" }).catch(() => {});
