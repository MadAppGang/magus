import { expect, test } from 'bun:test';
import { aboveInput, readinessStep, inputBoxShown, inputBoxEmpty, inputBoxUntyped, inputHolds, inputIsPartOf, holdForEnter, stoppedStage, progressDue, deliveryKey, parseDeliveryState, parseCancelMarker, lockInfoPid, notRunningAnswer, cancelAnswer, type DeliveryState, type ReadyState, type RestSample } from './deliver-core.ts';

import { lowPaneScreen, measuredLine, measuredScreens } from './testdata/low-pane-screen';

const sample = (at: number, rest: RestSample = 'at-rest') => ({ at, rest, screen: '○ api-manager  idle ' + at + 'ms\n❯ ', screenError: null });
test('REQ-9: changing band text cannot prevent readiness after two continuous seconds at rest', () => {
  let state: ReadyState = { restSince: null };
  for (const at of [1000, 1500, 2000, 2500, 2999, 3000]) {
    const v = readinessStep(state, sample(at));
    expect(v.ready).toBe(at === 3000); state = v.state;
  }
});
for (const interruption of ['working', 'no-agent', 'no-answer'] as const) test('REQ-9: rest must settle again after ' + interruption, () => {
  let state: ReadyState = { restSince: null };
  for (const [at, rest, ready] of [[0, 'at-rest', false], [2100, interruption, false], [2500, 'at-rest', false], [4499, 'at-rest', false], [4500, 'at-rest', true]] as const) {
    const verdict = readinessStep(state, sample(at, rest));
    expect(verdict.ready).toBe(ready); state = verdict.state;
  }
});

test('REQ-9: an unreadable screen or missing input box never licenses a send', () => {
  const state = { restSince: 1000 };
  for (const [screen, screenError, reason] of [[null, 'timed out', 'screen unreadable: timed out'], ['no prompt', null, 'no input box on screen yet']] as const) {
    expect(readinessStep(state, { ...sample(4000), screen, screenError })).toMatchObject({ ready: false, waiting: reason });
  }
});

test('REQ-9: only a leading prompt in the last twelve non-trailing-blank screen lines qualifies', () => {
  const tail = Array(11).fill('history').join('\n');
  expect(inputBoxShown('  ❯ input\n' + tail + '\n\n')).toBe(true);
  expect(inputBoxShown('❯ input\n' + tail + '\nmore')).toBe(false);
  expect(inputBoxShown('quoted ❯ input')).toBe(false);
});

test('REQ-11: report after ten seconds and not again for thirty seconds', () => {
  const startedAt = 900, first = startedAt + 10000;
  expect(progressDue({ startedAt, lastAt: null }, first - 1)).toBe(false);
  expect(progressDue({ startedAt, lastAt: null }, first)).toBe(true);
  expect(progressDue({ startedAt, lastAt: first }, first + 29999)).toBe(false);
  expect(progressDue({ startedAt, lastAt: first }, first + 30000)).toBe(true);
});

const pane = 'w9:pFM', pid = 4242;
const ended: DeliveryState = { schema: 1, pane, pid, phase: 'ended', typed: false, outcome: 'CANCELLED', at: 1000 };
test('REQ-13: only well-formed delivery records and positive holder pids are accepted', () => {
  expect(parseDeliveryState(JSON.stringify(ended))).toEqual(ended);
  for (const value of [null, '{', '[]', '{}', JSON.stringify({ ...ended, schema: 2 }), JSON.stringify({ ...ended, phase: 'other' }), JSON.stringify({ ...ended, typed: 'false' })]) expect(parseDeliveryState(value)).toBeNull();
  expect(parseCancelMarker(String(pid))).toBe(pid);
  expect(lockInfoPid(JSON.stringify({ pid }))).toBe(pid);
  for (const value of [null, '', 'bad', '0', '-1']) expect(parseCancelMarker(value)).toBeNull();
  for (const value of [null, '{', '{}', '{"pid":-1}']) expect(lockInfoPid(value)).toBeNull();
  const keys = ['w9:pFM', '%12', 'a/b', 'a_2fb'].map(deliveryKey);
  expect(new Set(keys).size).toBe(4);
  for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_]+$/);
});

test('REQ-13: only a stopped, matching, ended stage can confirm whether text was typed', () => {
  expect(cancelAnswer(pane, pid, ended, true)).toMatchObject({ code: 0, view: { pane, cancelled: true, typed: false } });
  expect(cancelAnswer(pane, pid, { ...ended, typed: true, outcome: 'SENT' }, true)).toMatchObject({ code: 3, view: { pane, cancelled: false, typed: true, outcome: 'SENT' } });
  for (const uncertain of [null, { ...ended, pid: pid + 1 }, { ...ended, phase: 'typing' as const }]) expect(cancelAnswer(pane, pid, uncertain, true).code).toBe(4);
  expect(cancelAnswer(pane, pid, ended, false).code).toBe(4);
  expect(notRunningAnswer(pane, null)).toMatchObject({ code: 0, view: { pane, running: false, last: null } });
});

test("[REQ-1062] reads the drawn box and distinguishes hints, dialogs and missing input", () => {
  expect(inputBoxEmpty("❯ old prompt\nanswer\n───\n❯ \n───\nfooter")).toBe(true);
  expect(inputBoxEmpty("❯ \nanswer\n❯ Try a suggestion\nfooter")).toBe(false);
  expect(inputBoxEmpty("❯ \nanswer\n❯ actual text")).toBe(false);
  expect(inputBoxEmpty("answer\nfooter")).toBeNull();
  expect(inputBoxEmpty("❯\ncontinuation")).toBe(true);
  expect(inputBoxEmpty("───\nanswer\n❯ draft\n───")).toBeNull();
});

test("[REQ-1062] only the last boxed input can prove the whole line", () => {
  const head = "a".repeat(40), tail = "z".repeat(40), line = head + " middle " + tail;
  const drawn = (input: string) => "❯ previous\n──── child-one ─\n❯ " + input + "\n──────\n❯ transcript";
  expect(inputHolds(drawn(line), line)).toBe("whole");
  expect(inputHolds(drawn("draft " + line), line)).toBe("partial");
  expect(inputHolds(drawn(line + " more"), line)).toBe("partial");
  expect(inputHolds(drawn(line + " " + line), line)).toBe("partial");
  expect(inputHolds("❯ " + line + "\nfooter", line)).toBe("whole");
  expect(inputHolds(drawn(head + " " + head + " " + tail), head + " " + head + " " + tail)).toBe("whole");
});

test("[REQ-1076] unseen input differs from a visible box with neither end of the line", () => {
  const line = "check the pane";
  expect(inputHolds("❯ " + line + "\n──────\nnot an input", line)).toBe("unseen");
  expect(inputHolds("Claude Code\nWorking…", line)).toBe("unseen");
  expect(inputHolds("──────\n❯ \n──────", line)).toBe("none");
  expect(inputHolds("──────\n❯ unrelated draft\n──────", line)).toBe("none");
});

test("[REQ-1062] clearing requires at least forty characters of the beginning and nothing else", () => {
  const start = "0123456789".repeat(4), line = start + " " + "z".repeat(40);
  const box = (input: string) => "───\n❯ " + input + "\n───";
  expect(inputIsPartOf(box(start), line)).toBe(true);
  expect(inputIsPartOf(box(line), line)).toBe(true);
  expect(inputIsPartOf(box(start), start)).toBe(true);
  for (const text of [start.slice(1), line.slice(-40), "draft " + line, line + " draft", ""]) {
    expect(inputIsPartOf(box(text), line)).toBe(false);
  }
  expect(inputIsPartOf(box("short"), "short")).toBe(false);
});

const visibleSuffix = "keep the source unchanged and report the measured result";
const clippedLine = (width: number, hidden: number) =>
  "sample/" + "p".repeat((width - 4) * hidden - "sample/".length) + " " + visibleSuffix;

test("[REQ-1610] finds the drawn top clip but ignores the same words in conversation", () => {
  const history = "The display said ↑ 5 more before it refreshed.";
  const line = clippedLine(59, 5);
  const screen = history + "\n" + lowPaneScreen(line, 59, { top: 5 }) + "\nIdle";
  expect(inputHolds(screen, line)).toBe("whole");
  expect(inputBoxShown(screen)).toBe(false);
  expect(inputBoxEmpty(history)).toBeNull();
  expect(aboveInput(history)).toBe(history);
});

for (const [width, hidden] of [[40, 1], [59, 5], [119, 12]] as const) {
  test(`[REQ-1611] returns whole at width ${width} with ${hidden} hidden rows of a long path`, () => {
    const line = clippedLine(width, hidden);
    expect(inputHolds(lowPaneScreen(line, width, { top: hidden }), line)).toBe("whole");
  });
}

test("[REQ-1611] counts rows that end early when words wrap", () => {
  const line = ["a".repeat(30), "b".repeat(28), "c".repeat(30), visibleSuffix].join(" ");
  expect(inputHolds(lowPaneScreen(line, 59, { top: 2 }), line)).toBe("whole");
});

for (const startsInSpareColumns of [true, false]) {
  test(`[REQ-1611] accepts a long word starting ${startsInSpareColumns ? "in spare columns" : "on its own row"}`, () => {
    const suffix = "z".repeat(45);
    const line = "leading " + "p".repeat(100) + " " + suffix;
    const top = startsInSpareColumns ? 2 : 3;
    const screen = lowPaneScreen(line, 59, { top, fillBeforeLongWord: startsInSpareColumns });
    expect(screen.split("\n").slice(1, -1)).toEqual(["  " + suffix]);
    expect(inputHolds(screen, line)).toBe("whole");
    expect(inputIsPartOf(screen, line)).toBe(true);
  });
}

for (const delta of [-1, 1]) {
  test(`[REQ-1611] returns partial when the marker claims one ${delta < 0 ? "fewer" : "more"} hidden row`, () => {
    const suffix = "z".repeat(54);
    const line = "p".repeat(112) + " " + suffix;
    // The prefix takes three 55-column rows but fits in two 57-column rows.
    const whole = lowPaneScreen(line, 59, { top: 3 });
    const wrongCount = whole.replace("↑ 3 more", `↑ ${3 + delta} more`);
    expect(whole.split("\n").slice(1, -1)).toEqual(["  " + suffix]);

    expect(inputHolds(whole, line)).toBe("whole");
    expect(inputHolds(wrongCount, line)).toBe("partial");
    expect(inputIsPartOf(wrongCount, line)).toBe(false);
  });
}

test("[REQ-1611] returns partial when foreign text adds one hidden row at the drawn width", () => {
  const line = clippedLine(59, 1);
  const withDraft = "q".repeat(55) + line;
  const whole = lowPaneScreen(line, 59, { top: 1 });
  const nearMiss = lowPaneScreen(withDraft, 59, { top: 2 });
  expect(lowPaneScreen(withDraft, 59).split("\n")).toHaveLength(lowPaneScreen(line, 59).split("\n").length + 1);
  expect(nearMiss.replace("↑ 2 more", "↑ 1 more")).toBe(whole);

  expect(inputHolds(whole, line)).toBe("whole");
  expect(inputHolds(nearMiss, line)).toBe("partial");
  expect(inputIsPartOf(nearMiss, line)).toBe(false);
});

test("[REQ-1611] returns partial when the end matches but the box shows other text too", () => {
  const prefix = "p".repeat(55);
  const line = prefix + " original " + visibleSuffix;
  for (const other of [line + " unrelated draft", prefix + " modified " + visibleSuffix]) {
    expect(inputHolds(lowPaneScreen(other, 59, { top: 1 }), line)).toBe("partial");
  }
});

test("[REQ-1611] returns none when a clipped box shows neither end of the prompt", () => {
  const line = clippedLine(59, 5);
  const other = line.replace(visibleSuffix, "Some unrelated notes with no part of the requested wording.");
  expect(inputHolds(lowPaneScreen(other, 59, { top: 5 }), line)).toBe("none");
});

test("[REQ-1611] requires 40 visible characters for a whole clipped line", () => {
  for (const length of [39, 40]) {
    const suffix = "Z".repeat(length);
    const line = "A".repeat(55) + suffix;
    const screen = lowPaneScreen(line, 59, { top: 1 });
    expect(screen.split("\n").slice(1, -1)).toEqual(["  " + suffix]);
    expect(inputHolds(screen, line)).toBe(length === 40 ? "whole" : "partial");
  }
});

test("[REQ-1611][REQ-1617] never authorizes Enter when the bottom clip hides the prompt's end", () => {
  const line = clippedLine(59, 5);
  const screen = lowPaneScreen(line, 59, { bottom: 5 });
  const unrelated = lowPaneScreen("q".repeat(275) + " unrelated ending", 59, { bottom: 5 });

  expect(inputHolds(screen, line)).toBe("partial");
  expect(inputHolds(unrelated, line)).toBe("none");
  for (const wasEmpty of [true, false]) {
    expect(holdForEnter(screen, line, wasEmpty)).toBe("partial");
    expect(holdForEnter(unrelated, line, wasEmpty)).toBe("partial");
  }
});

test("[REQ-1612] distinguishes a top-clipped box from an empty box or no box", () => {
  expect(inputBoxEmpty(lowPaneScreen(clippedLine(40, 1), 40, { top: 1 }))).toBe(false);
  expect(inputBoxEmpty(lowPaneScreen(clippedLine(59, 5), 59, { bottom: 5 }))).toBe(false);
  expect(inputBoxEmpty(lowPaneScreen("", 40))).toBe(true);
  expect(inputBoxEmpty("No input is visible")).toBeNull();
});

const startHint = 'Try "create a util logging.py that…"';
const startHintBox = lowPaneScreen(startHint, 59);

test("[REQ-1618] recognizes an empty input box as untyped", () => {
  expect(inputBoxUntyped(lowPaneScreen("", 59))).toBe(true);
});

test("[REQ-1618] recognizes a one-row quoted start hint as untyped but not empty", () => {
  expect(inputBoxUntyped(startHintBox)).toBe(true);
  expect(inputBoxEmpty(startHintBox)).toBe(false);
});

for (const [description, screen] of [
  ["the hint has a second input row", startHintBox.replace("\n" + "─".repeat(59), "\n  more text\n" + "─".repeat(59))],
  ["draft text starts with Try but has no quotes", lowPaneScreen("Try a different approach", 59)],
  ["draft text starts with Try and a quote but has no closing quote", lowPaneScreen('Try "a different approach', 59)],
  ["the box contains other draft text", lowPaneScreen('Review "the logging changes"', 59)],
  ["a hint-shaped row is clipped above", lowPaneScreen("x".repeat(55) + " " + startHint, 59, { top: 1 })],
  ["a hint-shaped row is clipped below", lowPaneScreen(startHint + " " + "x".repeat(55), 59, { bottom: 1 })],
  ["there is no input box", "Earlier answer\n" + startHint],
] as const) {
  test(`[REQ-1618] does not report untyped input when ${description}`, () => {
    expect(inputBoxUntyped(screen)).toBe(false);
  });
}

for (const [description, text, untyped] of [
  ["accepts exactly one quoted hint", 'Try "npm test and then npm run lint"', true],
  ["rejects two quoted parts", 'Try "npm test" and then "npm run lint"', false],
  ["rejects a quote inside the quoted part", 'Try "npm "test""', false],
  ["rejects text after the closing quote", 'Try "npm test" and report the result', false],
] as const) {
  test(`[REQ-1619] ${description} in a one-row input box`, () => {
    const screen = lowPaneScreen(text, 59);

    expect(inputBoxUntyped(screen)).toBe(untyped);
  });
}

test("[REQ-1613] checks both the visible span and the hidden rows before it", () => {
  const line = clippedLine(59, 5);
  const screen = lowPaneScreen(line, 59, { top: 5 });
  expect(inputIsPartOf(screen, line)).toBe(true);
  expect(inputIsPartOf(screen.replace("↑ 5 more", "↑ 4 more"), line)).toBe(false);
  expect(inputIsPartOf(screen.replace("↑ 5 more", "↑ 6 more"), line)).toBe(false);
  expect(inputIsPartOf(lowPaneScreen(line + " unrelated draft", 59, { top: 5 }), line)).toBe(false);
});

test("[REQ-1614] aboveInput excludes the clipped box and the footer", () => {
  const history = "Earlier request\nEarlier answer";
  const screen = lowPaneScreen(clippedLine(59, 5), 59, { top: 5 });
  expect(aboveInput(history + "\n" + screen + "\nIdle")).toBe(history);
});

test("[REQ-1615] whole boxes still distinguish empty input from an intact prompt", () => {
  const line = clippedLine(59, 1);
  const screen = lowPaneScreen(line, 59);
  expect(inputBoxShown(screen)).toBe(true);
  expect(inputBoxEmpty(screen)).toBe(false);
  expect(inputHolds(screen, line)).toBe("whole");
  expect(inputIsPartOf(screen, line)).toBe(true);
  expect(inputBoxEmpty(lowPaneScreen("", 59))).toBe(true);
});

test("[REQ-1615] a dialog is not input and a borderless prompt still counts", () => {
  expect(inputBoxEmpty("──────\nChoose an option\n❯ Continue\n──────")).toBeNull();
  const line = "report the result";
  expect(inputBoxShown("Earlier answer\n❯ " + line)).toBe(true);
  expect(inputHolds("Earlier answer\n❯ " + line, line)).toBe("whole");
  expect(aboveInput("Earlier answer\n❯ " + line)).toBe("Earlier answer");
  expect(inputBoxShown("Earlier answer")).toBe(false);
});

for (const { height, screen } of measuredScreens) {
  test(`[REQ-1610][REQ-1611][REQ-1612][REQ-1613] reads the measured 59-column layout at height ${height}`, () => {
    expect(inputBoxShown(screen)).toBe(false);
    expect(inputBoxEmpty(screen)).toBe(false);
    expect(inputHolds(screen, measuredLine)).toBe("whole");
    expect(inputIsPartOf(screen, measuredLine)).toBe(true);
  });
}

const enterLine = clippedLine(59, 1);
const shortEnterLine = "a".repeat(55) + "z".repeat(39);
for (const [line, visibleLine, evidence] of [
  [enterLine, enterLine, "whole"],
  [shortEnterLine, shortEnterLine, "partial"],
  [enterLine, "a".repeat(55) + "z".repeat(45), "none"],
] as const) {
  test(`[REQ-1617] gates Enter when clipped input evidence is ${evidence}`, () => {
    const screen = lowPaneScreen(visibleLine, 59, { top: 1 });
    expect(inputHolds(screen, line)).toBe(evidence);
    expect(holdForEnter(screen, line, true)).toBe(evidence === "whole" ? "whole" : "partial");
    expect(holdForEnter(screen, line, false)).toBe("partial");
  });
}

test("[REQ-1617] preserves whole-box evidence whether or not prior input was empty", () => {
  for (const [text, evidence] of [
    [enterLine, "whole"],
    [enterLine + " unrelated draft", "partial"],
    ["", "none"],
  ] as const) {
    const screen = lowPaneScreen(text, 59);
    expect(holdForEnter(screen, enterLine, true)).toBe(evidence);
    expect(holdForEnter(screen, enterLine, false)).toBe(evidence);
  }
});

test("[REQ-1061] only the stopped stage's own untyped record permits another attempt", () => {
  expect(stoppedStage({ ...ended, phase: "waiting", outcome: null }, pid)).toBe("untyped");
  expect(stoppedStage({ ...ended, phase: "typing", outcome: null }, pid)).toBe("typed");
  expect(stoppedStage({ ...ended, phase: "typed", typed: true, outcome: null }, pid)).toBe("typed");
  expect(stoppedStage(ended, pid + 1)).toBe("typed");
  expect(stoppedStage(null, pid)).toBe("typed");
});

test("[REQ-1061] cancellation without a live stage reports the last outcome and the safe exit", () => {
  for (const [code, last] of [
    [0, ended],
    [3, { ...ended, typed: true, outcome: "SENT" }],
    [4, { ...ended, phase: "typing", outcome: null }],
  ] satisfies [number, DeliveryState][]) {
    const answer = notRunningAnswer(pane, last);
    expect(answer).toMatchObject({ code, view: { pane, running: false, last: last.outcome } });
    if (code === 3) {
      expect(answer.view).toMatchObject({ typed: true });
      expect(JSON.stringify(answer.view)).toContain("do not type it again");
    }
  }
});
