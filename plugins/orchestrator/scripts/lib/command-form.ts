// How a script of this plugin is run, as text for a session to copy. `--cwd`,
// `--env-file` and `--config` keep Bun from reading the `.env` and the
// `bunfig.toml` of the folder the session works in; the script finds that folder
// again with `callerCwd`. No IO.

/** `text` as one word of a shell command. */
export function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** The command that runs `script`, a path below the plugin folder `root`, up to its arguments. */
export function scriptCommand(root: string, script: string): string {
  return `bun --cwd ${JSON.stringify(root)} --env-file=/dev/null --config=/dev/null ${JSON.stringify(`${root}/${script}`)}`;
}
