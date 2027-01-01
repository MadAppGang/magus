#!/bin/sh
# Starts meroku's MCP server, and only on a meroku that has one.
#
# A meroku without the `mcp` command does not refuse it: it opens its menu on /dev/tty.
# Claude Code starts servers on the user's own terminal, so that menu takes the keys the
# user types into the prompt. `meroku -h` prints the usage and exits before meroku touches
# the terminal, and the usage lists the command when it exists. `meroku help` is no
# substitute: where it is not a command either, it opens the same menu.
#
# exec leaves meroku alone on the pipes, with no second process for the whole session.

upgrade="the meroku tools need meroku 6.18.0 or newer"

if ! command -v meroku >/dev/null 2>&1; then
  echo "meroku is not on the PATH; $upgrade: brew install madappgang/tap/meroku" >&2
  exit 1
fi

newline='
'
case "$newline$(meroku -h </dev/null 2>&1)" in
  *"$newline  mcp [--project-dir "*) exec meroku mcp ;;
esac

echo "this meroku has no MCP server; $upgrade: brew upgrade madappgang/tap/meroku" >&2
exit 1
