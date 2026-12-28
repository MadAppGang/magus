// What each tool of a Linear MCP server does, by its name. Pure name lists; no
// IO. Two servers spell the same tools differently (`RetrieveEntities`,
// `get_issue`), so every name is compared in snake_case.
//
// The lists are exact, because a prefix proves nothing: `get_and_delete_issue`
// starts like a read. A name on no list is refused unless its words read as a
// plain read (`readsByItsWords`).

/** What a tool does to the tracker. `refused` is every write no session but triage may make. */
export type LinearClass = "read" | "comment" | "update" | "upload" | "attach" | "refused";

function words(text: string): string[] {
  return text.trim().split(/\s+/);
}

/** Reads of the servers whose tool names are PascalCase. */
const READS = words(`
  aggregate_initiatives aggregate_projects check_triage_responsibility describe_entity_types extract_images get_current_user
  get_project_update_draft get_pull_request_check_logs get_pull_request_diff get_pull_request_file get_risk_assessment
  get_workspace_usage_credit_balance get_workspace_usage_spend list_automation_repositories list_automations list_coding_sessions
  list_cycles list_document_templates list_documents list_eligible_teams_for_skill_sharing list_inbox_notifications
  list_initiative_labels list_initiative_updates list_initiative_views list_initiatives_in_view list_issue_labels
  list_issue_templates list_issue_views list_issues list_project_labels list_project_templates list_project_updates
  list_project_views list_projects list_pull_requests list_release_notes list_release_pipelines list_releases list_review_criteria
  list_team_members list_team_resources list_teams list_user_skills list_users list_workspace_resources
  list_workspace_usage_sessions query_initiative_activity query_issue_activity query_project_activity read_coding_session_trace
  read_file read_skill_guide retrieve_entities search_documentation search_entities suggest_document_properties
  suggest_icon_properties suggest_initiative_properties suggest_issue_properties suggest_project_properties
  suggest_release_properties view_image
`);

/** Reads of the servers whose tool names are snake_case, beyond those above. */
const SNAKE_CASE_READS = words(`
  get_issue get_issue_status list_issue_statuses list_comments get_attachment get_document get_project get_milestone list_milestones
  get_team get_user get_initiative list_initiatives get_status_updates list_customers
`);

const CLASSES: ReadonlyMap<string, LinearClass> = new Map<string, LinearClass>([
  ...[...READS, ...SNAKE_CASE_READS].map((name): [string, LinearClass] => [name, "read"]),
  ["post_comment", "comment"],
  ["save_comment", "comment"],
  ["create_comment", "comment"],
  ["update_issue", "update"],
  // With no issue named it creates one, so its caller must require a target.
  ["save_issue", "update"],
  ["prepare_file_upload", "upload"],
  ["prepare_attachment_upload", "upload"],
  ["create_attachment", "attach"],
  ["create_attachment_from_upload", "attach"],
]);

/** The first word of an unlisted name that may be a read. */
const READ_VERBS = new Set(words("aggregate check count describe extract fetch find get list lookup query read retrieve search view"));

/** Words that make an unlisted name a write wherever they stand after the first. */
const WRITE_WORDS = new Set(
  words(`
    accept add apply approve archive assign attach bulk cancel change check clear close complete convert copy create decline delete
    disable dismiss duplicate edit enable execute generate import insert invite link lock mark merge modify move mutate mutation notify
    patch pin post prepare promote prompt publish purge put react reassign reject remove rename reopen reorder replace reply request rerun reset resolve
    restore retire retry revoke run save send set share snooze split start stop submit subscribe sync toggle transfer trash trigger
    unarchive unassign unlink unpin unshare unsubscribe update upload upsert vote write
  `),
);

/** Words that join two actions in one name; the second may be a write no list here knows. */
const JOINING_WORDS = new Set(["and", "or", "then"]);

/** "RetrieveEntities" -> "retrieve_entities"; "getJiraIssue" -> "get_jira_issue"; snake_case unchanged. A hyphen counts as an underscore. */
export function snakeName(name: string): string {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
}

/** True when the server name contains "linear", any case. */
export function isLinearServer(server: string): boolean {
  return server.toLowerCase().includes("linear");
}

/** True when a snake_case name starts with a read verb and holds no write word and no joining word after it. */
function readsByItsWords(name: string): boolean {
  const [verb, ...rest] = name.split("_");
  return READ_VERBS.has(verb ?? "") && !rest.some((word) => WRITE_WORDS.has(word) || JOINING_WORDS.has(word));
}

/** The class of a Linear tool, from the exact lists; a name on no list is "read" only by its words, else "refused". */
export function linearClass(name: string): LinearClass {
  const snake = snakeName(name);
  return CLASSES.get(snake) ?? (readsByItsWords(snake) ? "read" : "refused");
}

/** Reads that answer with the server's own issue records. The others may return text somebody wrote. */
const ISSUE_READS = new Set(["retrieve_entities", "search_entities", "list_issues", "get_issue"]);

/** True for the reads whose answer is the server's own issue records, so their ids can be trusted. Exact names after `snakeName`. */
export function showsIssues(name: string): boolean {
  return ISSUE_READS.has(snakeName(name));
}

/** True for a name that deletes (`delete_`, `remove_`, `bulk_delete_` after `snakeName`), on any tracker. */
export function isDeleteName(name: string): boolean {
  return /^(delete|remove|bulk_delete)_/.test(snakeName(name));
}
