// Where new ticket windows open, from where this session runs and what the user
// stored, the same way for every script, so they cannot disagree about it.

import { type Multiplexer, type SessionMux, resolveHerdrBin } from "../../../hooks/lib/mux-core.ts";
import { type WindowMux, chooseWindowMux } from "../mux-choice.ts";
import { readUserConfig } from "../user-config.ts";
import { type CallerPlace, sessionMuxOf } from "./place.ts";

export interface MuxDeps {
  home: string;
  stateDir: string;
}

export interface MuxResolution {
  session: SessionMux;
  windows: WindowMux;
  stored: Multiplexer | null;
  storedError: string | null;
  herdrInstalled: boolean;
}

/** The session's multiplexer, as `place` says, and where new ticket windows open. */
export function resolveMux(env: Readonly<Record<string, string | undefined>>, place: CallerPlace, deps: MuxDeps): MuxResolution {
  const session = sessionMuxOf(place);
  const config = readUserConfig(deps.stateDir);
  const stored = config.ok ? config.config.multiplexer : null;
  const herdrInstalled = resolveHerdrBin(env, deps.home) !== null;
  return {
    session,
    windows: chooseWindowMux({ env, session, stored, herdrInstalled }),
    stored,
    storedError: config.ok ? null : config.error,
    herdrInstalled,
  };
}
