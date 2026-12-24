// The scripted allowance_status answers, pure, shared by the engine-kit fake (fake-claudish.ts) and
// the live fake MCP server (tests/claudish-status/fake-claudish-server.ts). Imports only scenario.ts,
// which imports nothing: it runs under `claude plugin test` (no Node) and under bun alike.
//
// Golden answers: claudish's own allowance_status TEXTS at the release tag v15.4.4, copied VERBATIM from
// claudish packages/cli/src/auth/accounts/allowance-status-golden.ts, and its answers to `render` over
// them. The same texts are the files in tests/claudish-status/allowance/testdata/ (PROVENANCE.md
// there says how each was made); on a claudish contract bump, re-copy both.
//
// The fakes answer as that claudish answers a `sections` argument: the report's header and only
// the named sections, with a sorted top-level `sections` list; an empty list or an unknown name is
// claudish's own invalid_args. `ignores-sections` answers as claudish 14.5.x does: the whole report
// whatever it is asked.

import { contractError, precontractUnknownTool } from './scenario'

// ── golden answers (claudish v15.4.4, verbatim) ───────────────────────────────

/** When the goldens were made, and the time their panels were drawn at. */
export const GOLDEN_ALLOWANCE_AT = '2026-10-26T09:00:00.000Z'

/** Supported, a WARN alert (alerts[] and trajectory.blocked[] both carry the gap); the pool in tokens, rates in tok/h. testdata/warn-tok.json */
export const GOLDEN_ALLOWANCE_WARN = `{"contract_version":1,"capabilities":["list","status","cancel","capture","capture_since_seq","capture_spans","resize","allowance","scroll","transcript"],"allowance":{"schema":"claudish.allowance.v1","generatedAt":"2026-10-26T09:00:00.000Z","forecastAt":"2026-10-26T08:57:12.000Z","provider":"openai-codex","strategy":"lookahead","alertModel":"ebr","evidence":"full","unit":"tok","assumption":null,"horizonHours":168,"accounts":[{"label":"work","id":"aaaaaaaaaaaa","planClass":"pro","deliverable":0.52,"binding":"len:10080","windows":[{"key":"len:10080","displayId":"7d","usedFraction":0.48,"resetAt":"2026-10-31T09:00:00.000Z","provenance":"observed","semantics":"fixed-start"}],"lambda":null,"calibration":{"beta":"calibrated","kappa":null},"active":true,"order":0,"lostAtReset":{"at":"2026-10-31T09:00:00.000Z","p10":0,"p50":0,"p90":0.02}},{"label":"home","id":"bbbbbbbbbbbb","planClass":"plus","deliverable":0.32,"binding":"len:300","windows":[{"key":"len:10080","displayId":"7d","usedFraction":0.36,"resetAt":"2026-11-01T06:00:00.000Z","provenance":"observed","semantics":"fixed-start"},{"key":"len:300","displayId":"5h","usedFraction":0.81,"resetAt":"2026-10-26T11:00:00.000Z","provenance":"observed","semantics":"sliding"}],"lambda":null,"calibration":{"beta":"coarse","kappa":"calibrated"},"active":false,"order":1,"lostAtReset":{"at":"2026-11-01T06:00:00.000Z","p10":0,"p50":0.01,"p90":0.06}}],"combined":{"remainingNow":58000000,"capacity":100000000},"burn":{"long":410000,"short":520000,"sustainable":246000,"unit":"tok/h"},"alerts":[{"level":"warn","since":"2026-10-26T08:15:00.000Z","gapStartEpoch":1793282400000,"gapStart":{"p10":"2026-10-29T08:00:00.000Z","p25":"2026-10-29T11:00:00.000Z","p50":"2026-10-29T14:00:00.000Z","p75":"2026-10-29T17:00:00.000Z","p90":"2026-10-29T20:00:00.000Z"},"gapEnd":{"p10":"2026-10-31T09:00:00.000Z","p25":"2026-10-31T09:00:00.000Z","p50":"2026-10-31T09:00:00.000Z","p75":"2026-10-31T09:00:00.000Z","p90":"2026-10-31T09:00:00.000Z"},"gapHours":{"p10":31,"p25":37,"p50":43,"p75":49,"p90":55},"pGap":0.86,"binding":[{"account":"work","window":"7d"},{"account":"home","window":"7d"}],"remedy":{"kind":"cut","cutToPercent":60,"until":"2026-10-31T09:00:00.000Z","pauseHours":14,"reason":null,"text":"cut to 60 % of current rate until Sat 09:00, or pause 14 h"}}],"blockedNow":false,"status":"ok","trajectory":{"history":[{"at":"2026-10-26T06:00:00.000Z","remaining":0.61,"provenance":"observed"},{"at":"2026-10-26T07:00:00.000Z","remaining":0.6,"provenance":"observed"},{"at":"2026-10-26T08:00:00.000Z","remaining":0.59,"provenance":"observed"},{"at":"2026-10-26T09:00:00.000Z","remaining":0.58,"provenance":"observed"}],"historyByAccount":[{"accountId":"aaaaaaaaaaaa","history":[{"at":"2026-10-26T06:00:00.000Z","remaining":0.29,"provenance":"observed"},{"at":"2026-10-26T07:00:00.000Z","remaining":0.28,"provenance":"observed"},{"at":"2026-10-26T08:00:00.000Z","remaining":0.27,"provenance":"observed"},{"at":"2026-10-26T09:00:00.000Z","remaining":0.26,"provenance":"observed"}]},{"accountId":"bbbbbbbbbbbb","history":[{"at":"2026-10-26T06:00:00.000Z","remaining":0.32,"provenance":"observed"},{"at":"2026-10-26T07:00:00.000Z","remaining":0.32,"provenance":"observed"},{"at":"2026-10-26T08:00:00.000Z","remaining":0.32,"provenance":"observed"},{"at":"2026-10-26T09:00:00.000Z","remaining":0.32,"provenance":"observed"}]}],"forecast":[{"at":"2026-10-27T09:00:00.000Z","p10":0.38,"p50":0.45,"p90":0.5,"pBlocked":0},{"at":"2026-10-28T09:00:00.000Z","p10":0.16,"p50":0.27,"p90":0.36,"pBlocked":0.02},{"at":"2026-10-29T09:00:00.000Z","p10":0,"p50":0.08,"p90":0.21,"pBlocked":0.31},{"at":"2026-10-30T09:00:00.000Z","p10":0,"p50":0,"p90":0.04,"pBlocked":0.86},{"at":"2026-10-31T09:00:00.000Z","p10":0.48,"p50":0.5,"p90":0.5,"pBlocked":0}],"resets":[{"at":"2026-10-31T09:00:00.000Z","account":"work","window":"7d","projected":false},{"at":"2026-11-01T06:00:00.000Z","account":"home","window":"7d","projected":false}],"blocked":[{"from":"2026-10-29T14:00:00.000Z","to":"2026-10-31T09:00:00.000Z","kind":"7d","probability":0.86}],"switches":[{"accountId":"bbbbbbbbbbbb","soonest":"2026-10-28T09:00:00.000Z","usual":"2026-10-28T20:00:00.000Z","latest":"2026-10-29T06:00:00.000Z","probability":0.97,"likelihood":{"start":"2026-10-28T08:00:00.000Z","stepHours":1,"p":[0.04,0.08,0.15,0.25,0.37,0.51,0.65,0.78,0.89,0.96,1,0.99,0.95,0.87,0.77,0.65,0.52,0.4,0.29,0.2,0.13,0.08,0.05,0.02]}},{"accountId":"aaaaaaaaaaaa","soonest":"2026-10-31T09:00:00.000Z","usual":"2026-10-31T09:00:00.000Z","latest":"2026-10-31T09:00:00.000Z","probability":0.86,"likelihood":{"start":"2026-10-31T09:00:00.000Z","stepHours":1,"p":[1]}}],"slower":{"factor":0.667,"switches":[{"accountId":"bbbbbbbbbbbb","soonest":"2026-10-28T19:00:00.000Z","usual":"2026-10-29T08:00:00.000Z","latest":"2026-10-29T21:00:00.000Z","probability":0.91,"likelihood":{"start":"2026-10-28T17:00:00.000Z","stepHours":1,"p":[0.06,0.14,0.27,0.43,0.61,0.78,0.91,0.99,1,0.94,0.82,0.66,0.49,0.33,0.2,0.1,0.04]}}],"blocked":[]},"spark48":"▇▇▇▆▆▆▅▅▅▄▄▄▃▃▃▂▂▂▁▁▁   ▒▒▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▒▒┊▁▁▁"},"sessions":[{"session":"1a2b3c4d","parent":"5e6f7a8b","account":"work","window":"7d","share":0.38,"usedFraction":0.19,"cu":19000000,"tokens":{"in":41200000,"out":900000,"cacheRead":35000000,"cacheWrite":0},"models":{"gpt-6-astra":412},"exactness":"pro-rata","firstAt":"2026-10-26T01:12:00.000Z","lastAt":"2026-10-26T08:55:00.000Z"},{"session":"9f8e7d6c","parent":null,"account":"work","window":"7d","share":0.21,"usedFraction":0.11,"cu":11000000,"tokens":{"in":22000000,"out":400000,"cacheRead":18500000,"cacheWrite":0},"models":{"gpt-6-astra":230},"exactness":"pro-rata","firstAt":"2026-10-25T13:40:00.000Z","lastAt":"2026-10-26T07:30:00.000Z"},{"session":"unattributed","parent":null,"account":"all","window":"7d","share":0.12,"usedFraction":0.06,"cu":6000000,"tokens":{"in":0,"out":0,"cacheRead":0,"cacheWrite":0},"models":{},"exactness":"external-unidentified","firstAt":"2026-10-24T09:00:00.000Z","lastAt":"2026-10-26T09:00:00.000Z"}],"usage":{"start":"2026-10-12T10:00:00.000Z","stepHours":1,"hours":336,"unit":"tok","coveredFrom":"2026-10-12T10:00:00.000Z","accounts":[{"accountId":"aaaaaaaaaaaa","cu":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,410000,0,0,0,0,0,0,0,410000,410000,410000,410000,410000,410000,410000,410000,410000]},{"accountId":"bbbbbbbbbbbb","cu":[380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,380000,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]}],"censored":[]}}}`

/** Supported, `insufficient-evidence`. testdata/no-evidence.json */
export const GOLDEN_ALLOWANCE_NO_EVIDENCE = `{"contract_version":1,"capabilities":["list","status","cancel","capture","capture_since_seq","capture_spans","resize","allowance","scroll","transcript"],"allowance":{"schema":"claudish.allowance.v1","generatedAt":"2026-10-26T09:00:00.000Z","forecastAt":null,"provider":"openai-codex","strategy":"sticky","alertModel":"sticky","evidence":"none","unit":"account-fraction","assumption":"equal-capacity","horizonHours":168,"accounts":[],"combined":{"remainingNow":null,"capacity":null},"burn":{"long":null,"short":null,"sustainable":null,"unit":"account-fraction/h"},"alerts":[],"blockedNow":false,"status":"insufficient-evidence","trajectory":{"history":[],"historyByAccount":[],"forecast":[],"resets":[],"blocked":[],"switches":[],"slower":{"factor":0.667,"switches":[],"blocked":[]},"spark48":""},"sessions":[],"usage":{"start":"2026-10-12T10:00:00.000Z","stepHours":1,"hours":336,"unit":"tok","coveredFrom":null,"accounts":[],"censored":[]}}}`

/** Supported, `allowance: null` with a reason (no account pool). testdata/unavailable.json */
export const GOLDEN_ALLOWANCE_UNAVAILABLE = `{"contract_version":1,"capabilities":["list","status","cancel","capture","capture_since_seq","capture_spans","resize","allowance","scroll","transcript"],"allowance":null,"reason":"no account pool is configured for openai-codex"}`

/** The answer to `render` (panel, 80 columns, dark, a Codex session) over the WARN golden. testdata/panel.json */
export const GOLDEN_ALLOWANCE_PANEL = `{"contract_version":1,"capabilities":["list","status","cancel","capture","capture_since_seq","capture_spans","resize","allowance","scroll","transcript","replay","view","allowance-render"],"allowance":{"schema":"claudish.allowance.v1","generatedAt":"2026-10-26T09:00:00.000Z","forecastAt":"2026-10-26T08:57:12.000Z","provider":"openai-codex","strategy":"lookahead","alertModel":"ebr","evidence":"full","unit":"tok","assumption":null,"horizonHours":168,"blockedNow":false,"status":"ok"},"rendered":{"part":"panel","columns":80,"renderedAt":"2026-10-26T09:00:00.000Z","styles":[{"fg":"#80F906"},{"fg":"#D8DAE5","bold":true},{"fg":"#0B0B12","bg":"#B07CFF","bold":true},{"fg":"#D8DAE5","bg":"#543F77"},{"fg":"#0B0B12","bg":"#80F906","bold":true},{"fg":"#D8DAE5","bg":"#407114"},{"fg":"#9AA0BC"},{"fg":"#9AA0BC","bg":"#352B4A"},{"fg":"#D8DAE5","bg":"#352B4A"},{"fg":"#D8DAE5","bg":"#2B4418"},{"fg":"#573C26"},{"fg":"#57432C"},{"fg":"#574B31"},{"fg":"#194F33"},{"fg":"#22E06B","bold":true},{"fg":"#FFB454","bold":true},{"fg":"#FACC15","bold":true},{"fg":"#FB923C","bold":true},{"fg":"#FF4D5E","bold":true},{"fg":"#D8DAE5"},{"fg":"#3A3D4E"},{"fg":"#634A8E"},{"fg":"#4B8812"},{"fg":"#9AA0BC","bold":true},{"bg":"#2C253D"},{"fg":"#B07CFF","bg":"#2C253D","bold":true},{"fg":"#3A3D4E","bg":"#2C253D"},{"fg":"#B07CFF","bg":"#2C253D"},{"fg":"#D8DAE5","bg":"#2C253D","bold":true},{"fg":"#634A8E","bg":"#2C253D"},{"fg":"#9AA0BC","bg":"#2C253D"},{"fg":"#80F906","bold":true},{"fg":"#B5767C"},{"fg":"#777981"},{"fg":"#60A5FA"},{"fg":"#22E06B"},{"fg":"#FFB454"},{"fg":"#FF4D5E"},{"fg":"#9AA0BC","bg":"#282A36"},{"fg":"#0B0B12","bg":"#22E06B","bold":true},{"fg":"#D8DAE5","bg":"#3A3D4E"},{"fg":"#0B0B12","bg":"#FFB454","bold":true}],"lines":[["   ",["┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓",0]],["   ",["┃",0]," ",["NEXT SWITCH",1],"   ",[" 1 ",2],[" work ",3]," ",["━━━━━━━━━▶",0]," ",[" 2 ",4],[" home ",5],"                              ",["┃",0]],["   ",["┃",0],"                                                                           ",["┃",0]],["   ",["┃",0],"   ",["▀▀▀█    ▄█   ▄█   ",0]," ",["switch in",6],"      ",[" 1 ",2],[" 5h ",3],["   ∞      ",7]," ",[" 7d ",3],[" 52% 5d0h  ",8],"     ",["┃",0]],["   ",["┃",0],"   ",["█▀▀▀     █    █   ",0],"                ",[" 2 ",4],[" 5h ",5],[" 19% 2h0m ",9]," ",[" 7d ",5],[" 64% 5d21h ",9],"     ",["┃",0]],["   ",["┃",0],"   ",["█▄▄▄ d  ▄█▄  ▄█▄ h",0],"                ",["█",10],["▆",11],["▄",12],["▂",13],["▁",14],["▂",15],["▄",16],["▆",17],["█",18]," ",["520k",18],["/h",6],"  ",["safe 246k",6],"           ",["┃",0]],["   ",["┃",0],"                                     ",["switch in ",6],["2d 11h",1],"                      ",["┃",0]],["   ",["┃",0],"                                     ",["likely ",6],["2d – 2d21h",1],"                     ",["┃",0]],["   ",["┃",0],"                                                                           ",["┃",0]],["   ",["┃",0],"   ",["      █                                                             ",6],"    ",["┃",0]],["   ",["┃",0],"   ",["      █                                                             ",6],"    ",["┃",0]],["   ",["┃",0],"   ",["───────now──────1d──────2d───────3d──────4d───────5d──────6d────────────",6],["┃",0]],["   ",["┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛",0]],[],["               ",["THIS WEEK",1]],["               ",["Sun  Mon     Tue     Wed     Thu     Fri     Sat     Sun     M",19]],["                ",["real ◀ ┃ ▶ predicted",1]],[["active",1],"         ",["░░░░░░░░",20],["┃",1],["▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓",21],["▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓",22],["▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓",21]],[["switch",6],"         ",["░░░░░░░░",20],["┃",1],"               ",["├──",6],["┼",23],["───┤",6],"                ",["┼",23],"               "],["                       ",["┃",1],"                                                       "],[[" 1 ",2],[" ",24],["work",25],["       ",24],["░░░░░░░",26],["█",27],["┃",28],["▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓",29],["····················",30],["┃",25],["▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓",29]],[[" 2 ",4]," ",["home",31],"       ",["░░░░░░░",20],["·",6],["┃",1],["···········",6],["−1% lost",32],["▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓",22],["·······",6],["┃",31],["········",6]],[],[["key",6],"            ",["▓",33]," ",["predicted",6],"   ",["░",20]," ",["no data",6],"      ",["┃",1]," ",["weekly refill",6]],["               ",["├─",6],["┼",23],["─┤",6]," ",["will switch, likely between",6]],[],["  ",[" 1 ",2]," ",["work",6],"   ",[" 2 ",4]," ",["home",6]],[],[["next",6],"           ",[" 1 ",2],[" ━━ 2d 11h ━━▶ ",6],[" 2 ",4],[" ━━ 2d 13h ━━▶ ",6],[" 1 ",2]],[],[["SPEED",1],"          ",["slow",6],"         ",["safe",6],["│",1],"    ",["fast",6]],[["last 2 hours",19],"   ",["██████████",34],["███████",35],["█████",36],["████",37],"  ",["520k",1],[" tok/h",6],"  ",["safe 246k tok/h",6],"  ",["too fast",18]],[["last day",19],"       ",["██████████",34],["███████",35],["█████",36],["████",37],"  ",["410k",1],[" tok/h",6],"  ",["safe 246k tok/h",6],"  ",["too fast",18]],[],[["ACCOUNT",1],"            ",["5H LEFT",1],"         ",["7D LEFT",1],"          ",["LOST",1]],[[" 1 ",2],[" ",24],["work",25],["  ",24],["active",28],["   ",24],["   ∞    ",38],["        ",24],["  52",39],["%   ",40],[" ",24],["↻5d0h",30],["   ",24],["–",30],["         ",24]],[[" 2 ",4]," ",["home",31],"  ",["next",19],"     ",["  ",41],["19%   ",40]," ",["↻2h0m",6],"  ",["  64%",39],["   ",40]," ",["↻5d21h",6],"  ",["−1%",32]," ",["↻5d21h",6]]]}}`

/** The same over the insufficient-evidence golden: one sentence. testdata/panel-no-evidence.json */
export const GOLDEN_ALLOWANCE_NO_EVIDENCE_PANEL = `{"contract_version":1,"capabilities":["list","status","cancel","capture","capture_since_seq","capture_spans","resize","allowance","scroll","transcript","replay","view","allowance-render"],"allowance":{"schema":"claudish.allowance.v1","generatedAt":"2026-10-26T09:00:00.000Z","forecastAt":null,"provider":"openai-codex","strategy":"sticky","alertModel":"sticky","evidence":"none","unit":"account-fraction","assumption":"equal-capacity","horizonHours":168,"blockedNow":false,"status":"insufficient-evidence"},"rendered":{"part":"panel","columns":80,"renderedAt":"2026-10-26T09:00:00.000Z","styles":[{"fg":"#9AA0BC"}],"lines":[[["Not enough usage recorded yet",0]]]}}`

// ── the variants the fakes answer ─────────────────────────────────────────────

/**
 * What allowance_status answers:
 * - warn, no-evidence: the golden answers above, cut to the `sections` asked, from a claudish that has
 *   the `allowance-render` capability: a `render` answers that report's drawing (renderReply);
 * - unavailable: the golden answer above, whatever it is asked;
 * - no-render: the WARN answer from a claudish that does not draw: no `allowance-render` capability,
 *   and a `render` it does not know is ignored;
 * - ignores-sections: the whole WARN answer whatever the `sections`, as claudish 14.5.x answers;
 * - capability-absent: the WARN answer with `allowance` taken out of its capabilities;
 * - unknown-tool-error: an error answer without a contract error body, as a claudish before 14.5 answers;
 * - unknown-tool-reject: the call rejects, as an MCP server that has no such tool may answer;
 * - refused: the contract's error body (claudish's own invalid_args);
 * - draws-panel: as warn, its pool in account fractions.
 */
export const ALLOWANCE_VARIANTS = [
  'warn', 'no-evidence', 'unavailable', 'capability-absent', 'unknown-tool-error', 'unknown-tool-reject', 'refused',
  'ignores-sections', 'no-render', 'draws-panel',
] as const

export type AllowanceVariant = (typeof ALLOWANCE_VARIANTS)[number]

export function isAllowanceVariant(v: unknown): v is AllowanceVariant {
  return typeof v === 'string' && (ALLOWANCE_VARIANTS as readonly string[]).includes(v)
}

/** An answer's text, or a rejection of the call with this message. */
export type AllowanceReply = { text: string; isError: boolean } | { reject: string }

/** The MCP error an SDK server answers for a tool it does not have. */
export const ALLOWANCE_UNKNOWN_TOOL_REJECTION = 'MCP error -32602: Tool allowance_status not found'

/** The report's sections a caller may name (claudish's `sections` enum). */
export const ALLOWANCE_SECTIONS = ['accounts', 'combined', 'burn', 'alerts', 'trajectory', 'sessions'] as const

/** The report's header keys: a partial report keeps every one. */
const HEADER_KEYS = [
  'schema', 'generatedAt', 'forecastAt', 'provider', 'strategy', 'alertModel', 'evidence', 'unit', 'assumption',
  'horizonHours', 'status', 'blockedNow',
] as const

type AnswerBody = { contract_version: number; capabilities: string[]; allowance: Record<string, unknown> | null; [k: string]: unknown }

/**
 * A golden answer cut to the `sections` asked, as claudish cuts it: absent → the text unchanged
 * (the whole report, byte for byte); an empty list or an unknown name → invalid_args; otherwise the
 * header and the named sections only, and a sorted top-level `sections` beside contract_version.
 * Compact JSON, as claudish answers.
 */
export function cutToSections(text: string, sections: unknown): AllowanceReply {
  if (sections === undefined) return { text, isError: false }
  if (!Array.isArray(sections) || sections.length === 0
    || !sections.every(s => typeof s === 'string' && (ALLOWANCE_SECTIONS as readonly string[]).includes(s))) {
    return { text: contractError('invalid_args', `'sections' must be a non-empty list of ${ALLOWANCE_SECTIONS.join(', ')}`), isError: true }
  }
  const body = JSON.parse(text) as AnswerBody
  if (body.allowance === null) return { text, isError: false }
  const names = [...new Set(sections as string[])].sort()
  const report = body.allowance
  const allowance: Record<string, unknown> = {}
  for (const k of HEADER_KEYS) if (k in report) allowance[k] = report[k]
  for (const k of names) allowance[k] = report[k]
  const { contract_version, capabilities, ...rest } = body
  return { text: JSON.stringify({ contract_version, sections: names, capabilities, ...rest, allowance }), isError: false }
}

/** The `sections` of a call's arguments, if any. */
function sectionsOf(args: Readonly<Record<string, unknown>> | undefined): unknown {
  return args?.sections
}

/** A golden report from a claudish that draws: the capabilities its answer to `render` announces. */
function drawing(text: string): string {
  const { capabilities } = JSON.parse(GOLDEN_ALLOWANCE_PANEL) as AnswerBody
  return JSON.stringify({ ...(JSON.parse(text) as AnswerBody), capabilities })
}

/**
 * The WARN report as claudish 15.4.4 sends it while no account's capacity in tokens is known: the pool
 * in account fractions, the rates still in tok/h.
 */
function fractionReport(): string {
  const body = JSON.parse(GOLDEN_ALLOWANCE_WARN) as AnswerBody
  return JSON.stringify({
    ...body,
    allowance: { ...body.allowance, unit: 'account-fraction', assumption: 'equal-capacity', combined: { remainingNow: 0.84, capacity: 2 } },
  })
}

/** The `render.columns` claudish takes. */
const RENDER_COLUMNS = { min: 20, max: 400 } as const

/**
 * claudish 15.4.4's answer to `render`: invalid_args for a malformed one, or for one beside
 * `sections`; `allowance: null` for a session that does not spend the Codex pool (none given reads as
 * the Claude pool, which has no accounts here); else `panel`, the report's header and the drawing. One
 * drawing is held per report, so every width and appearance gets it, its `columns` saying 80; no row is
 * held.
 */
function renderReply(render: unknown, sections: unknown, panel: string): AllowanceReply {
  const invalid = (message: string): AllowanceReply => ({ text: contractError('invalid_args', message), isError: true })
  if (typeof render !== 'object' || render === null || Array.isArray(render)) {
    return invalid("'render' must be an object {part, columns, appearance, session?}")
  }
  const { part, columns, appearance, session } = render as Record<string, unknown>
  if (part !== 'row' && part !== 'panel') return invalid("'render.part' must be one of row, panel")
  if (typeof columns !== 'number' || !Number.isInteger(columns) || columns < RENDER_COLUMNS.min || columns > RENDER_COLUMNS.max) {
    return invalid(`'render.columns' must be an integer from ${RENDER_COLUMNS.min} to ${RENDER_COLUMNS.max}`)
  }
  if (appearance !== 'light' && appearance !== 'dark') return invalid("'render.appearance' must be one of light, dark")
  if (session !== undefined && typeof session !== 'string') return invalid("'render.session' must be a string")
  if (sections !== undefined) return invalid("'render' and 'sections' cannot be used together")
  if (part === 'row') return { reject: 'the fake holds no row drawing' }
  const spec = (session ?? '').trim().toLowerCase()
  if (spec.startsWith('cx@') || spec.startsWith('codex@')) return { text: panel, isError: false }
  const { contract_version, capabilities } = JSON.parse(panel) as AnswerBody
  const reason = spec === '' || spec.startsWith('claude')
    ? 'no account pool is configured for native-anthropic'
    : 'this session does not spend an account pool'
  return { text: JSON.stringify({ contract_version, capabilities, allowance: null, reason }), isError: false }
}

/** What a claudish that draws answers: the drawing for a `render`, else the report cut to its sections. */
function drawingReply(report: string, panel: string, args: Readonly<Record<string, unknown>> | undefined): AllowanceReply {
  return args?.render === undefined ? cutToSections(drawing(report), sectionsOf(args)) : renderReply(args.render, sectionsOf(args), panel)
}

export function allowanceReply(variant: AllowanceVariant, args?: Readonly<Record<string, unknown>>): AllowanceReply {
  switch (variant) {
    case 'warn':
      return drawingReply(GOLDEN_ALLOWANCE_WARN, GOLDEN_ALLOWANCE_PANEL, args)
    case 'no-evidence':
      return drawingReply(GOLDEN_ALLOWANCE_NO_EVIDENCE, GOLDEN_ALLOWANCE_NO_EVIDENCE_PANEL, args)
    case 'no-render':
      return cutToSections(GOLDEN_ALLOWANCE_WARN, sectionsOf(args))
    case 'unavailable':
      return cutToSections(GOLDEN_ALLOWANCE_UNAVAILABLE, sectionsOf(args))
    case 'ignores-sections':
      return { text: GOLDEN_ALLOWANCE_WARN, isError: false }
    case 'capability-absent': {
      const body = JSON.parse(GOLDEN_ALLOWANCE_WARN) as { capabilities: string[] }
      return cutToSections(JSON.stringify({ ...body, capabilities: body.capabilities.filter(c => c !== 'allowance') }), sectionsOf(args))
    }
    case 'unknown-tool-error':
      return { text: precontractUnknownTool('allowance_status'), isError: true }
    case 'unknown-tool-reject':
      return { reject: ALLOWANCE_UNKNOWN_TOOL_REJECTION }
    case 'refused':
      return { text: contractError('invalid_args', "'provider' must be 'codex'"), isError: true }
    case 'draws-panel':
      return drawingReply(fractionReport(), GOLDEN_ALLOWANCE_PANEL, args)
  }
}
