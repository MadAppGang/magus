#!/usr/bin/env bun
/**
 * Prints the orchestrator role of the session it runs in, for command text:
 * {"role":"manager"}, {"role":"child"} or {"role":null}. A triage session runs these commands
 * as an ordinary session does, so for it the answer is null too. Always exits 0.
 */
import { homedir } from "node:os";
import { managedRole } from "../hooks/lib/managed-role.ts";

const role = managedRole(process.env.CLAUDE_CODE_SESSION_ID, process.env, process.env.HOME || homedir());
console.log(JSON.stringify({ role: role === "triage" ? null : role }));
