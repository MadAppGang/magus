import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "web-calls.ts");
type Line = Record<string, unknown>;
const use = (id: string, name: string, input: Line = {}) => ({
  type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
});
const result = (id: string, content: unknown, isError = false, toolUseResult?: unknown) => ({
  type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] },
  ...(toolUseResult === undefined ? {} : { toolUseResult }),
});
const rows = (...lines: (Line | string)[]) =>
  lines.map(line => typeof line === "string" ? line : JSON.stringify(line)).join("\n") + "\n";

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), "web-calls-"));
  const path = join(cwd, "session.jsonl");
  const put = (...lines: (Line | string)[]) => writeFileSync(path, rows(...lines));
  const run = (...args: string[]) => spawnSync(process.execPath, ["--no-env-file", SCRIPT, ...args], {
    cwd, env: { ...process.env, HOME: cwd }, encoding: "utf8", timeout: 5000,
  });
  const check = (expected: string) => {
    const output = run(path);
    expect(output.status).toBe(0);
    expect(output.stdout).toBe(expected + "\n");
  };
  return { cwd, path, put, run, check, close: () => rmSync(cwd, { recursive: true, force: true }) };
}

// REQ-9
test("counts search outputs with URLs and reports failed, empty or missing results separately", () => {
  const t = setup();
  try {
    t.put(
      use("native", "WebSearch"), result("native", "https://search.example/native"),
      use("mcp", "mcp__exa__web_search_exa"), result("mcp", [{ type: "text", text: "http://search.example/exa" }]),
      use("fallback", "mcp__firecrawl__firecrawl_search"), result("fallback", "", false, { content: [{ text: "https://search.example/fallback" }] }),
      use("empty", "WebSearch"), result("empty", "No results"),
      use("error", "WebSearch"), result("error", "error from https://search.example/error", true),
      use("missing", "WebSearch"),
      use("wrong-server", "mcp__web_search__other"), result("wrong-server", "https://search.example/ignored"),
      { type: "assistant", message: { content: [{ type: "text", text: "WebSearch and curl https://search.example/mention" }] } },
      "{broken",
    );
    t.check("search=3 fetch=0 shell=0 empty=3");
    const urls = t.run("--urls", t.path);
    expect(urls.status).toBe(0);
    expect(urls.stdout).toBe("");
  } finally { t.close(); }
});

test("counts fetches across subagents once by ID and lists only opened unique URLs", () => {
  const t = setup();
  try {
    const open = "https://source.example/page";
    const scrape = "https://source.example/other";
    const nativeFetch = (id: string, url: string, text: string, code = 200) => [
      use(id, "WebFetch", { url }),
      result(id, "", false, { code, codeText: code === 200 ? "OK" : "Bad Request", bytes: Buffer.byteLength(text), result: text, url }),
    ];
    t.put(
      ...nativeFetch("fetch", open, "content"),
      use("replay", "mcp__exa__web_fetch_exa", { url: open }), result("replay", "repeat"),
      ...nativeFetch("http-error", "https://source.example/missing", "An error response with text", 400),
      use("tool-error", "mcp__exa__web_fetch_exa", { url: "https://source.example/error" }), result("tool-error", "unavailable", true),
      use("missing", "WebFetch", { url: "https://source.example/noresult" }),
      ...nativeFetch("no-text-native", "https://source.example/blank", ""),
      use("no-text-mcp", "mcp__exa__web_fetch_exa", { url: "https://source.example/image" }),
      result("no-text-mcp", [{ type: "image", data: "AA==" }]),
    );
    const subagents = join(t.cwd, "session/subagents");
    mkdirSync(subagents, { recursive: true });
    writeFileSync(join(subagents, "one.jsonl"), rows(
      use("fetch", "WebFetch", { url: open }), result("fetch", "duplicate"),
      use("scrape", "mcp__firecrawl__firecrawl_scrape", { url: scrape }), result("scrape", "content"),
    ));
    // REQ-21: A successful fetch without text neither counts nor opens a URL.
    t.check("search=0 fetch=3 shell=0 empty=5");
    const urls = t.run(t.path, "--urls");
    expect(urls.status).toBe(0);
    expect(urls.stdout.trimEnd().split("\n").sort()).toEqual([open, scrape].sort());
  } finally { t.close(); }
});

test("counts successful shell calls without treating failed calls or multiple URLs as opened", () => {
  const t = setup();
  try {
    t.put(
      use("curl", "Bash", { command: "curl https://source.example/curl" }), result("curl", "content"),
      use("bad", "Bash", { command: "curl https://source.example/bad" }), result("bad", "curl: failed", true),
      use("wget", "Bash", { command: "wget https://source.example/a https://source.example/b" }), result("wget", "content"),
      use("gh", "Bash", { command: "gh api repos/example/repo" }), result("gh", "content"),
      use("npm", "Bash", { command: "npm view example version" }), result("npm", "content"),
      use("missing", "Bash", { command: "curl https://source.example/noresult" }),
      use("other", "Bash", { command: "gh issue list" }), result("other", "content"),
    );
    t.check("search=0 fetch=0 shell=4 empty=2");
    const urls = t.run(t.path, "--urls");
    expect(urls.status).toBe(0);
    expect(urls.stdout).toBe("https://source.example/curl\n");
  } finally { t.close(); }
});

// REQ-9, REQ-21
test("counts web commands at shell command boundaries, including inside substitutions", () => {
  const commands = [
    "curl URL", "true\nwget URL", "true; gh api URL", "true && npm view URL",
    "true & curl URL", "true | wget URL", "(curl URL)", "echo $(curl URL)", "echo `curl URL`",
    "for i in x; do curl URL; done", "if true; then wget URL; fi",
    "FOO=1 sudo env BAR=2 timeout 5 curl 'URL'",
    "if curl URL; then :; fi", "while wget URL; do break; done",
    "until curl URL; do break; done", "if false; then :; else wget URL; fi",
    "! curl URL", "time /usr/bin/curl URL", "/usr/bin/wget URL",
    'printf "%s" "$(curl URL)"', 'printf "%s" "`wget URL`"',
  ];
  const t = setup();
  try {
    const urls = commands.map((_, i) => `https://source.example/${i}`);
    t.put(...commands.flatMap((command, i) =>
      [use(`shell-${i}`, "Bash", { command: command.replace("URL", urls[i]!) }), result(`shell-${i}`, "ok")]));

    t.check(`search=0 fetch=0 shell=${commands.length} empty=0`);
    // Command recognition for the summary does not establish that a URL was opened.
  } finally { t.close(); }
});

test("ignores quoted shell data and download commands without a web URL in the same command", () => {
  const commands = [
    "printf '%s' 'prefix; curl URL'", "echo curl URL", "curlish URL", "gh issue list URL", "npm install URL",
    "cat <<'EOF'\ncurl URL\nEOF", "echo '$(wget URL)'", 'printf "%s" "prefix; curl URL"',
    'printf "%s" "line one\nwget URL"', "curl --version; printf '%s' URL",
    "wget --help", "curl ftp://source.example/file",
  ];
  const t = setup();
  try {
    t.put(...commands.flatMap((command, i) =>
      [use(`shell-${i}`, "Bash", { command: command.replace("URL", `https://source.example/${i}`) }), result(`shell-${i}`, "ok")]));

    t.check("search=0 fetch=0 shell=0 empty=0");
    const opened = t.run(t.path, "--urls");
    expect(opened.status).toBe(0);
    expect(opened.stdout).toBe("");
  } finally { t.close(); }
});

// REQ-29
const remoteUrl = "https://docs.example/page";
const webRequests = ["curl", "wget"].flatMap(tool => [
  { command: `${tool} "${remoteUrl}"`, opens: remoteUrl },
  { command: `${tool} docs.example`, opens: null },
  { command: `u=${remoteUrl} && ${tool} "$u"`, opens: remoteUrl },
  { command: `u=${remoteUrl}; ${tool} "$u"`, opens: remoteUrl },
  { command: `for u in ${remoteUrl}; do ${tool} "` + '${u}"; done', opens: null },
  { command: `${tool} https://localhost.example/page`, opens: "https://localhost.example/page" },
]);

test.each(webRequests)("counts a remote page request: $command", ({ command, opens }) => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", "response body"));
    t.check("search=0 fetch=0 shell=1 empty=0");
    const opened = t.run(t.path, "--urls");
    expect(opened.status).toBe(0);
    expect(opened.stdout).toBe(opens ? opens + "\n" : "");
  } finally { t.close(); }
});

// REQ-29
const notWebRequests = [
  ...["curl", "wget"].flatMap(tool => [
    ...["localhost", "127.0.0.1", "[::1]"].flatMap(host => [
      `${tool} "http://${host}:8080/page"`,
      `${tool} "${host}"`,
    ]),
    `u=http://localhost/page; ${tool} "$u"`,
    `${tool} --help ${remoteUrl}`,
    `${tool} ${remoteUrl} --version`,
    `${tool} --help docs.example`,
    `${tool}; printf '%s' ${remoteUrl}`,
  ]),
  "gh api --help",
  `gh api --help; printf '%s' ${remoteUrl}`,
];

test.each(notWebRequests)("ignores a local or informational shell call: %s", command => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", "nonempty output"));
    t.check("search=0 fetch=0 shell=0 empty=0");
    const opened = t.run(t.path, "--urls");
    expect(opened.status).toBe(0);
    expect(opened.stdout).toBe("");
  } finally { t.close(); }
});

// REQ-32
const otherUrl = "https://elsewhere.example/not-the-page";
const shellUrlCases = [
  { command: `curl ${remoteUrl}; printf '%s' '${otherUrl}'`, opens: null },
  { command: `curl ${remoteUrl} && printf '%s' '${otherUrl}'`, opens: remoteUrl },
  { command: `printf '%s' '${otherUrl}'; gh api repos/example/repo`, opens: null },
  // REQ-34: Two successful steps that request the same page list it once.
  { command: `curl ${remoteUrl} && wget ${remoteUrl}`, opens: remoteUrl },
  { command: `npm view example version; curl ${remoteUrl}`, opens: null },
  { command: `curl ${remoteUrl} ${remoteUrl}`, opens: remoteUrl },
  { command: `wget docs.example ${remoteUrl}`, opens: null },
  { command: `u=${remoteUrl} && unused=${otherUrl} && curl "$u"`, opens: remoteUrl },
  { command: `curl -O ${remoteUrl}`, opens: remoteUrl },
  { command: `wget -O '${otherUrl}' '${remoteUrl}'`, opens: remoteUrl },
  { command: `wget -O '${otherUrl}'`, opens: null, counts: false },
];

test.each(shellUrlCases)("lists only the page attributable to the web requests: $command", ({ command, opens, counts = true }) => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", "response body"));
    t.check(`search=0 fetch=0 shell=${counts ? 1 : 0} empty=0`);
    const opened = t.run(t.path, "--urls");
    expect(opened.status).toBe(0);
    expect(opened.stdout).toBe(opens ? opens + "\n" : "");
  } finally { t.close(); }
});

const firstPage = "https://docs.example/z";
const secondPage = "https://docs.example/a";
const firstRequest = `curl ${firstPage}`;
const secondRequest = `curl ${secondPage}`;
const bothPages = `${firstPage}\n${secondPage}\n`;

test.each([
  ["request before OR", `${firstRequest} || echo fallback`, ""],
  ["request after OR", `true || ${firstRequest}`, ""],
  ["request before semicolon", `${firstRequest}; echo done`, ""],
  ["request after directory change", `cd /tmp; ${firstRequest}`, firstPage + "\n"],
  ["request using a variable from before the semicolon", `u=${firstPage}; curl "$u"`, firstPage + "\n"],
  ["request before newline", `${firstRequest}\necho done`, ""],
  ["request after newline", `true\n${firstRequest}`, firstPage + "\n"],
  ["request between newlines with a command after it", `true\n${firstRequest}\necho done`, ""],
  ["request with a trailing semicolon", `${firstRequest};`, firstPage + "\n"],
  ["request with a trailing newline", `${firstRequest}\n`, firstPage + "\n"],
  ["request before ampersand", `${firstRequest} & echo done`, ""],
  ["request after ampersand", `true & ${firstRequest}`, ""],
  ["request in a subshell", `(${firstRequest})`, ""],
  ["request in a substitution", `echo "$(${firstRequest})"`, ""],
  ["request in a condition", `if true; then ${firstRequest}; fi`, ""],
  ["pipe before the request", `true | ${firstRequest}`, firstPage + "\n"],
  ["pipe after the request", `${firstRequest} | jq .`, firstPage + "\n"],
  ["AND before the request", `true && ${firstRequest}`, firstPage + "\n"],
  ["AND after the request", `${firstRequest} && echo done`, firstPage + "\n"],
] as const)("REQ-817-15: --urls checks the chain for one %s", (_label, command, stdout) => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", "response body"));
    t.check("search=0 fetch=0 shell=1 empty=0");
    const opened = t.run(t.path, "--urls");
    expect(opened.status).toBe(0);
    expect(opened.stdout).toBe(stdout);
  } finally { t.close(); }
});

const compoundUrlCases = [
  { name: "REQ-817-15: lists both pages when every request is in the final chain",
    command: `cd /tmp; echo ready\ntrue | ${firstRequest} && ${secondRequest} | jq .;\n`, stdout: bothPages },
  { name: "REQ-817-15: lists neither page when one request is outside the final chain",
    command: `${firstRequest}; echo ready\ntrue | ${secondRequest};\n`, stdout: "" },
  { name: "REQ-33 lists both pages in order with an echo between requests",
    command: `${firstRequest} && echo next && ${secondRequest}`, stdout: bothPages },
  { name: "REQ-33 lists both pages in order when each request pipes into a parser",
    command: `${firstRequest} | jq . && ${secondRequest} | jq .`, stdout: bothPages },
  { name: "REQ-33 lists both pages when parser arguments contain quoted separators and brackets",
    command: `${firstRequest} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])" && ${secondRequest} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])"`,
    stdout: bothPages },
  { name: "REQ-33 lists both pages with an empty echo between the quoted parser steps",
    command: `${firstRequest} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])" && echo "" && ${secondRequest} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])"`,
    stdout: bothPages },
  { name: "REQ-35 lists nothing when a semicolon separates the quoted parser steps",
    command: `${firstRequest} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])"; ${secondRequest} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])"`,
    stdout: "" },
  { name: "REQ-29, REQ-33 list both pages when curl uses -s before each URL",
    command: `curl -s ${firstPage} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])" && curl -s ${secondPage} | python3 -c "import sys, json; d=json.load(sys.stdin); print('x:', d['a'])"`,
    stdout: bothPages },
  { name: "REQ-35 lists nothing when a semicolon separates requests",
    command: `${firstRequest}; ${secondRequest}`, stdout: "" },
  { name: "REQ-35 lists nothing when a line break separates requests",
    command: `${firstRequest}\n${secondRequest}`, stdout: "" },
  { name: "REQ-35 lists nothing when an OR operator separates requests",
    command: `${firstRequest} || ${secondRequest}`, stdout: "" },
  { name: "REQ-35 lists nothing when a request runs in the background",
    command: `${firstRequest} & ${secondRequest}`, stdout: "" },
  { name: "REQ-35 lists nothing when a request runs in a loop",
    command: `${firstRequest} && for i in one; do ${secondRequest}; done`, stdout: "" },
  { name: "REQ-35 lists nothing when a condition controls a request",
    command: `${firstRequest} && if true; then ${secondRequest}; fi`, stdout: "" },
  { name: "REQ-35 lists nothing when a request runs in a subshell",
    command: `${firstRequest} && (${secondRequest})`, stdout: "" },
  { name: "REQ-35 lists nothing when even a non-web step contains a command substitution",
    command: `${firstRequest} && echo "$(printf next)" && ${secondRequest}`, stdout: "" },
  { name: "REQ-35 lists nothing when a request runs in a backtick substitution",
    command: `${firstRequest} && echo "\`${secondRequest}\`"`, stdout: "" },
  { name: "REQ-36 lists nothing when one web command requests several pages",
    command: `${firstRequest} https://docs.example/extra && ${secondRequest}`, stdout: "" },
  { name: "REQ-36 lists nothing when one web command has no attributable URL",
    command: `${firstRequest} && gh api repos/example/repo`, stdout: "" },
  { name: "REQ-37 lists nothing when the compound Bash call fails",
    command: `${firstRequest} && ${secondRequest}`, stdout: "", failed: true },
];

test.each(compoundUrlCases)("$name", ({ command, stdout, failed = false }) => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", failed ? "curl: failed" : "response body", failed));
    // REQ-38: The summary counts Bash calls, not the web commands inside them.
    t.check(failed ? "search=0 fetch=0 shell=0 empty=1" : "search=0 fetch=0 shell=1 empty=0");
    const opened = t.run(t.path, "--urls");
    expect(opened.status).toBe(0);
    expect(opened.stdout).toBe(stdout);
  } finally { t.close(); }
});

test.each([
  ["lists no address after conflicting assignments in an if",
    `if test -n "$USE_PRIMARY"; then u=${firstPage}; else u=${secondPage}; fi; curl "$u"`, ""],
  ["lists no address after conflicting assignments in a conditional chain",
    `test -n "$USE_PRIMARY" && u=${firstPage} || u=${secondPage}; curl "$u"`, ""],
  ["lists no address after consecutive assignments of different values",
    `u=${firstPage}; u=${secondPage}; curl "$u"`, ""],
  ["lists the address once after consecutive assignments of the same value",
    `u=${firstPage}; u=${firstPage}; curl "$u"`, firstPage + "\n"],
] as const)("REQ-819-5: --urls %s", (_label, command, stdout) => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", "response body"));
    const opened = t.run(t.path, "--urls");
    expect(opened.status, opened.stderr).toBe(0);
    expect(opened.stdout).toBe(stdout);
  } finally { t.close(); }
});

const assignedPage = "https://example.com/a";
const variableRequest = 'curl -s "$u"';

test.each([
  ["ignores the echo argument before a real assignment", `echo u=note; u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["finds a prefix assignment after another assignment", `unused=note u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["finds an assignment after a newline", `:\nu=${assignedPage}\n${variableRequest}`, assignedPage],
  ["finds an assignment after an ampersand", `: & u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["finds an assignment after a pipe with Bash lastpipe enabled",
    `shopt -s lastpipe; : | u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["finds a conflicting assignment after an opening parenthesis",
    `(u=${otherUrl}); u=${assignedPage}; ${variableRequest}`, null],
  ["ignores an assignment-shaped argument after an opening parenthesis",
    `(echo u=${otherUrl}); u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["finds a conflicting assignment behind local",
    `f() { local u=${otherUrl}; }; u=${assignedPage}; ${variableRequest}`, null],
  ["ignores an assignment-shaped argument in a function body",
    `f() { echo u=${otherUrl}; }; u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["finds an assignment after export", `export u=${assignedPage}; ${variableRequest}`, assignedPage],
  ...["export -n", "declare -x", "typeset -x", "readonly --"].map(declaration =>
    [`finds an assignment after ${declaration}`, `${declaration} u=${assignedPage}; ${variableRequest}`, assignedPage] as const),
  ["finds an assignment after then", `if true; then u=${assignedPage}; fi; ${variableRequest}`, assignedPage],
  ["finds an assignment after do", `for item in one; do u=${assignedPage}; done; ${variableRequest}`, assignedPage],
  ["finds an assignment after else", `if false; then :; else u=${assignedPage}; fi; ${variableRequest}`, assignedPage],
  ["finds an assignment after an opening brace", `{ u=${assignedPage}; }; ${variableRequest}`, assignedPage],
  ...["echo", "printf %s", "make"].flatMap(tool => [
    [`ignores ${tool}'s assignment-shaped argument on its own`, `${tool} u=${otherUrl}; ${variableRequest}`, null] as const,
    [`does not let ${tool}'s argument conflict with a real assignment`,
      `u=${assignedPage}; ${tool} u=${otherUrl}; ${variableRequest}`, assignedPage] as const,
  ]),
  ["attributes no URL to two different real assignments", `u=${assignedPage}; export u=${otherUrl}; ${variableRequest}`, null],
  ["finds an assignment after a leading redirection and its target",
    `> /dev/null u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["ignores an assignment-shaped redirection target after export",
    `export > u=x; u=${assignedPage}; ${variableRequest}`, assignedPage],
  ["attributes no URL when the second real assignment follows a redirection",
    `u=${assignedPage}; > /dev/null u=${otherUrl}; ${variableRequest}`, null],
] as const)("shell URL attribution %s", (_label, command, url) => {
  const t = setup();
  try {
    t.put(use("call", "Bash", { command }), result("call", "response body"));
    const opened = t.run(t.path, "--urls");
    expect(opened.status, opened.stderr).toBe(0);
    expect(opened.stdout).toBe(url ? url + "\n" : "");
  } finally { t.close(); }
});

test("counts an assignment after an opening backtick without attributing a page", () => {
  const t = setup();
  try {
    for (const [prefix, shell] of [["", 1], ["echo ", 0]] as const) {
      const command = `echo \`${prefix}u=${assignedPage}; ${variableRequest}\``;
      t.put(use("call", "Bash", { command }), result("call", "response body"));
      t.check(`search=0 fetch=0 shell=${shell} empty=0`);
      const opened = t.run(t.path, "--urls");
      expect(opened.status, opened.stderr).toBe(0);
      expect(opened.stdout).toBe("");
    }
  } finally { t.close(); }
});

test("rejects missing arguments, missing files and transcripts without readable lines", () => {
  const t = setup();
  try {
    const missing = t.run(t.path);
    t.put("", "{not JSON", "plain text");
    for (const output of [t.run(), missing, t.run(t.path)]) {
      expect(output.status).toBe(2);
      expect(output.stdout).toBe("");
      expect(output.stderr.trim()).not.toBe("");
      expect(output.stderr.trim().split("\n")).toHaveLength(1);
    }
    t.put({ type: "assistant", message: { content: [] } });
    t.check("search=0 fetch=0 shell=0 empty=0");
  } finally { t.close(); }
});
