// Runs nostr-agent, here or on the machine that has the Nostr identity. All
// Nostr work (relays, encryption, identity, message state) happens in that CLI;
// the mod only presents its JSON.

import { exec } from "herdr";
import { agentArgs, parseResult, printable } from "./inbox.js";

export const reason = (error) => printable(error?.message ?? error, 300) || "unknown error";

/**
 * One nostr-agent call on `conn` = { on, bin, limit, timeout }. Resolves with
 * its JSON. An error that has `unstarted` means the program never ran there
 * (not installed, machine unreachable, timed out).
 */
export async function callAgent(conn, action, options = {}) {
  const args = agentArgs(action, options, conn.limit);
  let ran;
  try {
    ran = await exec(conn.bin, args, { on: conn.on, timeout: conn.timeout });
  } catch (error) {
    const failure = new Error(reason(error));
    failure.unstarted = true;
    throw failure;
  }
  return parseResult(ran);
}
