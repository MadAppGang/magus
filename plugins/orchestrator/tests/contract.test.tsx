import { expect } from "claude-code/testing";
import { test } from "./kit";
import type {
  OrchestratorAsk, OrchestratorFiled, OrchestratorMove, OrchestratorNeed,
  OrchestratorNotes, OrchestratorRecord as PublicRecord, OrchestratorRow,
} from "../types";
import {
  parseRecord,
  type OrchestratorAsk as StateAsk,
  type OrchestratorFiled as StateFiled,
  type OrchestratorMove as StateMove,
  type OrchestratorNotes as StateNotes,
  type NotesOwner,
  type OrphanNotes,
  type OrchestratorRecord as StateRecord,
} from "../scripts/lib/state-core";
import { identity, record, taskRows, MANAGER, NOW } from "./testdata";

type Same<A, B> = 0 extends (1 & A) | (1 & B) ? false
  : [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

// [REQ-1140] Check the wire shapes as well as agreement between their mirrors.
export type PublicNotesContract = [
  Assert<Same<OrchestratorAsk, {
    id: string; text: string; where: string; since: number; closedAt: number | null; answer: string | null;
  }>>,
  Assert<Same<OrchestratorMove, { at: number; step: string; from: string | null; to: string }>>,
  Assert<Same<OrchestratorFiled, { job: string; ticket: string; url: string | null; at: number }>>,
  Assert<Same<OrchestratorNotes, {
    schema: 1; key: string; rev: number; updatedAt: number;
    owner: NotesOwner | null; nextAsk: number;
    asks: OrchestratorAsk[]; moves: OrchestratorMove[]; filed: OrchestratorFiled[];
  }>>,
  Assert<Same<OrchestratorAsk, StateAsk>>,
  Assert<Same<OrchestratorMove, StateMove>>,
  Assert<Same<OrchestratorFiled, StateFiled>>,
  Assert<Same<OrchestratorNotes, StateNotes>>,
  Assert<Same<NotesOwner, { name: string | null; product: string; parent: string | null }>>,
  Assert<Same<OrphanNotes, { key: string; owner: NotesOwner | null; asks: StateAsk[]; unreadable: boolean }>>,
  Assert<Same<PublicRecord, StateRecord>>,
  Assert<Same<Pick<PublicRecord, "asks" | "moves" | "filed" | "notesUnreadable">, {
    asks: OrchestratorAsk[]; moves: OrchestratorMove[]; filed: OrchestratorFiled[]; notesUnreadable: boolean;
  }>>,
  Assert<Same<OrchestratorNeed, { from: "self" | "child"; who: string; text: string }>>,
  Assert<Same<OrchestratorRow["needs"], OrchestratorNeed[]>>,
  Assert<Same<Parameters<typeof parseRecord>, [string | null, string | null, string | null]>>,
  Assert<Same<ReturnType<typeof parseRecord>, PublicRecord | null>>,
];

test("[REQ-1140] TEST-1601 [§4.8] public mod and Bun record shapes agree through the wire files", () => {
  const expected: PublicRecord = record({
    tasks: taskRows(), deps: [{ kind: "release", ref: "api 2.0", since: NOW, doneAt: null, note: "publication" }],
    holds: [{ what: "staging", since: NOW }], blocked: { reason: "choose", since: NOW },
  });
  const parsed: PublicRecord | null = parseRecord(JSON.stringify(identity({ updatedAt: expected.updatedAt })), JSON.stringify({
    schema: 1, key: expected.key, updatedAt: expected.updatedAt,
    rev: expected.rev, tasks: expected.tasks, deps: expected.deps, holds: expected.holds,
    blocked: expected.blocked, state: expected.state, doneAt: expected.doneAt,
  }), null);
  expect(parsed).toEqual({
    ...expected, asks: [], moves: [], filed: [], notesUnreadable: false,
  });
});

test("[REQ-1140] exposes all three persisted notes lists on an existing record", () => {
  const notes: OrchestratorNotes = {
    schema: 1, key: MANAGER, rev: 3, updatedAt: NOW,
    owner: { name: "api-manager", product: identity().product, parent: identity().parent }, nextAsk: 2,
    asks: [{ id: "a1", text: "Where?", where: "api-manager", since: NOW, closedAt: null, answer: null }],
    moves: [{ at: NOW, step: "Draft", from: null, to: "next" }],
    filed: [{ job: "Deploy", ticket: "DEMO-5", url: null, at: NOW }],
  };
  const json = JSON.stringify(notes);
  const parsed = parseRecord(JSON.stringify(identity()), null, json);
  expect(parsed?.asks).toEqual(notes.asks);
  expect(parsed?.moves).toEqual(notes.moves);
  expect(parsed?.filed).toEqual(notes.filed);
  expect(parsed?.notesUnreadable).toBe(false);
  expect(parseRecord(null, null, json)).toBeNull();
});
