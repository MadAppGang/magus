// Whether a session may merge its own pull request, judged from what
// `gh pr view --json` says of it, and which repository an address of git names. Pure.
// A field that is not there, or has a value not known here, is a reason against the merge.

type Obj = Record<string, unknown>;

/** One check of a pull request: a check run, or a commit status. */
export type PrCheck = { name: string; state: "passed" | "skipped" | "pending" | "failed" };

export type PullRequest = {
  number: number;
  url: string;
  open: boolean;
  draft: boolean;
  /** The branch it comes from, and its newest commit. */
  branch: string;
  head: string;
  base: string;
  /** Its branch is in another repo, a fork, whatever that branch is called. */
  fork: boolean;
  changesRequested: boolean;
  /** Whether GitHub would merge it now: its `mergeStateStatus`. */
  mergeState: string;
  checks: PrCheck[];
};

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One entry of `statusCheckRollup`. A result that is not known counts as failed. */
function checkOf(entry: Obj): PrCheck {
  const name = [entry.name, entry.context].find((n) => typeof n === "string" && n !== "");
  const named = (state: PrCheck["state"]): PrCheck => ({ name: typeof name === "string" ? name : "a check with no name", state });
  if (typeof entry.state === "string" && entry.status === undefined) {
    if (entry.state === "SUCCESS") return named("passed");
    return named(entry.state === "PENDING" || entry.state === "EXPECTED" ? "pending" : "failed");
  }
  if (entry.status !== "COMPLETED") return named("pending");
  if (entry.conclusion === "SUCCESS") return named("passed");
  return named(entry.conclusion === "NEUTRAL" || entry.conclusion === "SKIPPED" ? "skipped" : "failed");
}

/** Reads the answer of `gh pr view --json`; not ok, naming the field, when one is missing or of another kind. */
export function parsePullRequest(text: string): { ok: true; pr: PullRequest } | { ok: false; error: string } {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return { ok: false, error: "gh gave no JSON" };
  }
  if (!isObject(o)) return { ok: false, error: "gh gave no pull request" };
  const { number, url, state, isDraft, headRefName, headRefOid, baseRefName, reviewDecision, latestReviews, statusCheckRollup, isCrossRepository, mergeStateStatus } = o;
  const wrong = (field: string): { ok: false; error: string } => ({ ok: false, error: `gh gave no usable ${field}` });
  if (typeof number !== "number" || !Number.isSafeInteger(number)) return wrong("number");
  if (typeof url !== "string") return wrong("url");
  if (typeof state !== "string") return wrong("state");
  if (typeof isDraft !== "boolean") return wrong("isDraft");
  if (typeof headRefName !== "string") return wrong("headRefName");
  if (typeof headRefOid !== "string") return wrong("headRefOid");
  if (typeof baseRefName !== "string") return wrong("baseRefName");
  if (typeof isCrossRepository !== "boolean") return wrong("isCrossRepository");
  if (typeof mergeStateStatus !== "string") return wrong("mergeStateStatus");
  // Null or empty when the repo requires no review; the reviews themselves then say what was asked for.
  if (reviewDecision !== null && typeof reviewDecision !== "string") return wrong("reviewDecision");
  if (!Array.isArray(latestReviews) || !latestReviews.every(isObject)) return wrong("latestReviews");
  if (!Array.isArray(statusCheckRollup) || !statusCheckRollup.every(isObject)) return wrong("statusCheckRollup");
  const changesRequested = reviewDecision === "CHANGES_REQUESTED" || latestReviews.some((review) => review.state === "CHANGES_REQUESTED");
  return {
    ok: true,
    pr: {
      number,
      url,
      open: state === "OPEN",
      draft: isDraft,
      branch: headRefName,
      head: headRefOid,
      base: baseRefName,
      fork: isCrossRepository,
      changesRequested,
      mergeState: mergeStateStatus,
      checks: statusCheckRollup.map(checkOf),
    },
  };
}

/**
 * The repository an address of git names, as "<host>/<path>"; null for one with no
 * host, such as a folder. The way there does not count: scheme, user name, port 22 or
 * 443, capitals in the host, a trailing ".git". GitHub's host for ssh over 443 is GitHub.
 */
export function repositoryAt(address: string): string | null {
  const [, name, port = "", path = ""] =
    /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#\\]*@)?([^/?#\\@:]+)(?::(\d*))?\/+([^?#]*)$/i.exec(address) ?? /^(?:[^/:]*@)?([^/:@]+)(:)(?!\/\/)\/*(.+)$/.exec(address) ?? [];
  if (name === undefined) return null;
  const host = name.toLowerCase() === "ssh.github.com" ? "github.com" : name.toLowerCase();
  return `${host}${/^(?:|:|22|443)$/.test(port) ? "" : `:${port}`}/${path.replace(/\/+$/, "").replace(/\.git$/, "")}`;
}

/** A repository on GitHub, as the arguments of gh name it. */
export type GithubRepo = { host: string; path: string };

/** The GitHub repository an address of git names; null unless it is a host, an owner and a repo. */
export function githubRepo(address: string): GithubRepo | null {
  const [, host, path] = /^([a-z0-9][a-z0-9.-]*)\/([\w.-]*\w[\w.-]*\/[\w.-]*\w[\w.-]*)$/i.exec(repositoryAt(address) ?? "") ?? [];
  return host === undefined || path === undefined ? null : { host, path };
}

/** Whether the pull request at `url` is one of `repo`; GitHub tells no capitals from small letters in names. */
export function isPullRequestOf(url: string, repo: GithubRepo): boolean {
  return new RegExp(`^https?://${RegExp.escape(`${repo.host}/${repo.path}`)}/pull/\\d+$`, "i").test(url);
}

const PR_STATES = ["OPEN", "MERGED", "CLOSED"];

/** The state in the answer of `gh pr view --json state`: OPEN, MERGED or CLOSED; null when it names none of them. */
export function pullRequestState(text: string): string | null {
  try {
    const o: unknown = JSON.parse(text);
    return isObject(o) && typeof o.state === "string" && PR_STATES.includes(o.state) ? o.state : null;
  } catch {
    return null;
  }
}

/** The merge states in which GitHub merges at once. */
const READY_STATES = ["CLEAN", "HAS_HOOKS"];

/** Why `pr` may not be merged from the commit `head` of `branch` into `base`; null when it may. */
export function pullRequestRefusal(pr: PullRequest, at: { branch: string; head: string; base: string }): string | null {
  if (!pr.open) return "it is not open";
  if (pr.branch !== at.branch) return `it is the pull request of ${pr.branch}, not of ${at.branch}`;
  if (pr.fork) return "it comes from a fork, so its branch is not the one of this repo";
  if (pr.head !== at.head) return `its head is ${pr.head}, not this commit ${at.head}`;
  if (pr.base !== at.base) return `its base is ${pr.base}, not the default branch ${at.base}`;
  if (pr.draft) return "it is a draft";
  if (pr.changesRequested) return "a review asks for changes";
  const named = (state: PrCheck["state"]): string => pr.checks.filter((check) => check.state === state).map((check) => check.name).join(", ");
  const failed = named("failed");
  if (failed !== "") return `these checks did not pass: ${failed}`;
  const pending = named("pending");
  if (pending !== "") return `these checks have not ended: ${pending}`;
  if (named("passed") === "") return "no check has passed on it";
  if (pr.mergeState === "UNKNOWN") return "GitHub has not worked out yet whether it can be merged; ask again in a moment";
  return READY_STATES.includes(pr.mergeState) ? null : `GitHub does not merge it as it is: its merge state is ${pr.mergeState}`;
}
