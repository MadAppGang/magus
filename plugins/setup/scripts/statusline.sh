#!/bin/bash
# Claude Code Status Line — colorful worktree-aware status with plan limits, reset countdowns & process RAM usage
# Receives JSON session data via stdin
# Part of statusline plugin (MadAppGang/magus)
#
# `statusline.sh --sources` renders nothing. It prints which source answered the
# theme and the worktree chip colour, one line each, plus one line under herdr when
# herdr owns the pane. It is decided here, before stdin is read, so it never waits on
# a terminal or an open pipe. /setup:statusline-customize runs it.

SOURCES_ONLY=0
if [ "${1:-}" = "--sources" ]; then
  SOURCES_ONLY=1
  input=''
else
  input=$(cat)
fi

# ── Debug: capture raw JSON for test fixtures ─────────────
# Set STATUSLINE_DEBUG=1 to save each render's input JSON
if [ "$SOURCES_ONLY" = "0" ] && [ "${STATUSLINE_DEBUG:-0}" = "1" ]; then
  DEBUG_DIR="$HOME/.claude/.statusline-debug"
  mkdir -p "$DEBUG_DIR"
  printf '%s\n' "$input" > "${DEBUG_DIR}/$(date +%s).json"
fi

# ── Config file (optional) ───────────────────────────────
CONFIG_FILE="$HOME/.claude/statusline-config.json"

SHOW_MODEL=true
SHOW_EFFORT=true
SHOW_BRANCH=true
SHOW_WORKTREE=true
SHOW_COST=true
SHOW_DURATION=true
SHOW_CONTEXT_BAR=true
SHOW_PLAN_LIMITS=true
SHOW_CLAUDISH_PLAN=true
SHOW_DIFF=true
SHOW_VIM=true
SHOW_AGENT=true
SHOW_SESSION_NAME=true
# Config key `.sections.memory` toggles the segment labelled `RAM` in the output.
# The key keeps its original `memory` name for back-compat — renaming it would
# break every existing ~/.claude/statusline-config.json.
SHOW_MEMORY=true
CTX_BAR_WIDTH=12
PLAN_BAR_WIDTH=10
# Measure the ctx bar against Claude Code's auto-compact window rather than the
# model's full context window, when one is configured. `false` restores the
# model-window measure. See resolve_autocompact_window.
CONTEXT_AUTOCOMPACT=true
THEME="default"
# `appearance` picks the light-on-dark or dark-on-light variant of $THEME.
# "auto" resolves it from the terminal at render time — see resolve_appearance().
APPEARANCE="auto"
# Wrap onto extra lines when the rendered width exceeds the terminal. Claude Code
# prints every line the command emits, so this costs nothing but vertical space.
# `wrap: "off"` restores the old single-line behaviour; `max_lines` caps the row
# count, and 0 means no cap.
WRAP="auto"
MAX_LINES=0
# Fewest lines and aligned columns are in genuine tension: giving each bar its own
# labelled row lines their left edges up, and usually costs a row that packing them
# together would not. `layout` picks which one wins.
#   auto    — fewest lines; use the gutter only when it costs nothing (default)
#   aligned — always use the gutter once wrapping starts, even at the cost of a row
#   compact — never use the gutter
LAYOUT="auto"
# ── Icons ────────────────────────────────────────────────
# `icons.nerd_font` is OPT-IN and defaults to false. Nerd Font glyphs live in the
# Unicode private use areas, so an unpatched font renders them as tofu (□) or, worse,
# as blank space — a segment that silently vanishes. Coverage is also PARTIAL and
# varies by font: on a machine with 0xProto Nerd Font installed, U+F035B (nf-md-memory)
# renders while U+F2DB (nf-fa-microchip) and U+F4BC (nf-oct-cpu) come out blank. So
# "the user has a Nerd Font" is NOT sufficient to enable this — /setup:statusline-install
# renders the actual glyph and asks the user to confirm they can see it.
ICONS_NERD_FONT=false

if [ -f "$CONFIG_FILE" ] && command -v jq >/dev/null 2>&1; then
  eval "$(jq -r '
    # The output goes through eval, so every value is quoted: a config string stays a string.
    def d(v; fallback): if v == null then fallback else v end | tostring | @sh;
    "SHOW_MODEL=\(d(.sections.model; true))",
    "SHOW_EFFORT=\(d(.sections.effort; true))",
    "SHOW_BRANCH=\(d(.sections.branch; true))",
    "SHOW_WORKTREE=\(d(.sections.worktree; true))",
    "SHOW_COST=\(d(.sections.cost; true))",
    "SHOW_DURATION=\(d(.sections.duration; true))",
    "SHOW_CONTEXT_BAR=\(d(.sections.context_bar; true))",
    "SHOW_PLAN_LIMITS=\(d(.sections.plan_limits; true))",
    "SHOW_CLAUDISH_PLAN=\(d(.sections.claudish_plan; true))",
    "SHOW_DIFF=\(d(.sections.diff; true))",
    "SHOW_VIM=\(d(.sections.vim; true))",
    "SHOW_AGENT=\(d(.sections.agent; true))",
    "SHOW_SESSION_NAME=\(d(.sections.session_name; true))",
    "SHOW_MEMORY=\(d(.sections.memory; true))",
    "ICONS_NERD_FONT=\(d(.icons.nerd_font; false))",
    "CTX_BAR_WIDTH=\(d(.context_bar_width; 12))",
    "PLAN_BAR_WIDTH=\(d(.plan_bar_width; 10))",
    "CONTEXT_AUTOCOMPACT=\(d(.context_autocompact; true))",
    "THEME=\(d(.theme; "default"))",
    "APPEARANCE=\(d(.appearance; "auto"))",
    "WRAP=\(d(.wrap; "auto"))",
    "MAX_LINES=\(d(.max_lines; 0))",
    "LAYOUT=\(d(.layout; "auto"))"
  ' "$CONFIG_FILE" 2>/dev/null)"
fi

# ── Appearance detection (light vs dark terminal) ─────────
# One resolution order, shared with magus and tmux-setup, first answer wins:
#
#   1. `appearance` config key            (the script's own flag)
#   2. $STATUSLINE_APPEARANCE             (the script's own variable)
#   3. Claude Code's own theme setting — claude_theme_appearance
#   4. inside tmux: the theme of the client showing THIS pane's session
#   5. $TERM_THEME
#   6. OSC 11 probe — NO STEP HERE. The statusline child has no controlling
#      terminal: stdin, stdout and stderr are all pipes and /dev/tty is "Device
#      not configured", so there is nowhere to send a query and nothing to read.
#   7. COLORFGBG — tmux's session-scope copy inside tmux, $COLORFGBG outside
#   8. dark
#
# Step 3 is the background Claude Code actually draws: its `theme` setting, or
# for a custom theme the built-in it is based on. It answers for every theme but
# `auto`, so for most people nothing below it runs. `auto` means Claude follows
# the terminal itself, which is what steps 4-7 work out.
# The setting is shared by every session, so sessions set to different themes all
# follow the last /theme pick (ai-docs/terminal-theme-resolution.md, last section).
#
# Step 4 is the probe the statusline cannot make itself, made by tmux instead.
# tmux 3.6+ asks each client OSC 11 on attach and subscribes to its mode-2031
# theme reports, so #{client_theme} is live, and it is per CLIENT: a session
# shown in a dark window and another in a light one each get their own answer.
# It is also exactly what Claude Code's `/theme auto` sees inside tmux — tmux
# answers the pane's OSC 11 from that client and forwards the 2031 reports —
# so the statusline switches when the UI above it does. It outranks TERM_THEME
# because TERM_THEME is frozen into Claude's environment at launch, while the
# session may since have been attached from a different window. Blink on the
# iPad reports no theme, leaves #{client_theme} empty, and falls through.
#
# Only the exact lowercase words `light` and `dark` count at steps 1-4. Anything
# else — `Light`, `auto`, empty, unset — is no opinion and the next step runs.
# Nothing here prints a warning at any step: the dark default is a decision, not a
# failure.
#
# Inside tmux, $COLORFGBG is deliberately NOT read from the environment. Claude Code
# inherits it once at launch and freezes it; on this machine it sat at "15;0" (dark)
# through an entire light session. tmux's session-scope copy is refreshed on every
# client attach because tmux-setup's conf lists COLORFGBG in `update-environment`,
# so that one is asked instead. Outside tmux there is no refreshed copy, so the
# environment is read as-is: stale in the same way, but still the best signal left
# before the default.
#
# herdr reports no client theme and keeps no session copy of COLORFGBG, so in a
# herdr pane outside tmux step 4 does not run and step 7 reads $COLORFGBG as it
# does outside tmux. Under herdr inside tmux the outer tmux client is the terminal
# herdr draws on, so steps 4 and 7 still read it. `--sources` names the step.
#
# The tmux query forks, so its verdict (light, dark, or none) is cached for 30s.
# Environment reads are free and are never cached — a cached env verdict would let
# one pane's TERM_THEME mask another's. The cache is one user-wide file, not one
# per session, so two sessions attached from a light and a dark client can mask each
# other for up to 30s; that is pre-existing behaviour and accepted.

# >>> resolve_appearance  (test-statusline.ts extracts between these markers — keep them)
TMUX_COLORFGBG_CACHE="$HOME/.claude/.statusline-tmux-colorfgbg"

# Prints light|dark for a "<fg>;<bg>" (or "<fg>;<x>;<bg>") string; prints nothing
# otherwise. A lone number is not a fg;bg pair, so it needs at least one ';'.
parse_colorfgbg() {
  case "$1" in
    *\;*) ;;
    *) return ;;
  esac
  local bg="${1##*;}"
  case "$bg" in
    7|15) printf 'light' ;;
    0|1|2|3|4|5|6|8|9|10|11|12|13|14) printf 'dark' ;;
  esac
}

# Prints light|dark|none from tmux's session-scope COLORFGBG, via the 30s cache.
tmux_colorfgbg_verdict() {
  if [ -r "$TMUX_COLORFGBG_CACHE" ]; then
    local cache_age now_s
    now_s=$(date +%s)
    cache_age=$((now_s - $(stat -f %m "$TMUX_COLORFGBG_CACHE" 2>/dev/null || stat -c %Y "$TMUX_COLORFGBG_CACHE" 2>/dev/null || echo 0)))
    if [ "$cache_age" -lt 30 ] 2>/dev/null; then
      case "$(cat "$TMUX_COLORFGBG_CACHE" 2>/dev/null)" in
        light) printf 'light'; return ;;
        dark)  printf 'dark';  return ;;
        none)  printf 'none';  return ;;
      esac
    fi
  fi

  local verdict=""
  if command -v tmux >/dev/null 2>&1; then
    verdict=$(parse_colorfgbg "$(tmux show-environment COLORFGBG 2>/dev/null | cut -d= -f2-)")
  fi
  [ -n "$verdict" ] || verdict="none"
  printf '%s\n' "$verdict" > "$TMUX_COLORFGBG_CACHE" 2>/dev/null
  printf '%s' "$verdict"
}

# Prints light|dark from the client showing $TMUX_PANE's session, the most
# recently active one when several are attached; prints nothing when no
# attached client has reported a theme or the pane is gone. `list-clients -t`,
# not `display -p -t`: display falls back to ANY client when the session has
# none attached, and would paint a detached session with a stranger's theme.
# When the dotfiles' tmux theme.sh runs, `@theme_dark` is the mode it decided
# for that client (1 dark, 0 light): the terminal's report, unless a per-host
# setting (prefix+T "This screen") or a pin overrides it, so the status line
# follows the menu for a terminal that never reports a change (rootshell
# on iPad, 2026-10). Without theme.sh it expands empty and the report decides.
# Not cached — it is one fork, and a cache is what would make it lag.
tmux_client_theme() {
  [ -n "${TMUX_PANE:-}" ] || return 0
  command -v tmux >/dev/null 2>&1 || return 0
  local line act decided reported
  line=$(tmux list-clients -t "$TMUX_PANE" -F '#{client_activity} #{E:@theme_dark} #{client_theme}' 2>/dev/null | sort -rn | head -1)
  read -r act decided reported <<EOF
$line
EOF
  # A field left empty shifts the rest left, so a lone light|dark is the report.
  case "$decided" in light|dark) reported=$decided; decided= ;; esac
  case "$decided" in
    1) printf 'dark'; return ;;
    0) printf 'light'; return ;;
  esac
  case "$reported" in
    light|dark) printf '%s' "$reported" ;;
  esac
}

# Prints light|dark from Claude Code's own theme setting: the background the
# status line is drawn on. `theme` in settings.json is a built-in name (light,
# dark-ansi, light-daltonized, ...) or `custom:<name>`, whose themes/<name>.json
# names the built-in it is based on in `base`. `auto`, a missing file or an
# unknown name prints nothing. Builtins only — `read` and `=~` — so no process
# starts on a run, and a switch shows at the next refresh without watching the
# files. Claude Code writes top-level keys at a two-space indent, which keeps a
# plugin option that is also called "theme" from answering.
claude_theme_appearance() {
  local dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}" text="" name re
  [ -r "$dir/settings.json" ] || return 0
  IFS= read -r -d '' text < "$dir/settings.json"
  re='"theme"[[:space:]]*:[[:space:]]*"([^"]*)"'
  case "$text" in
    *$'\n  "'*) re=$'\n  '"$re" ;;
  esac
  [[ $text =~ $re ]] || return 0
  name=${BASH_REMATCH[1]}
  case "$name" in
    custom:*)
      [ -r "$dir/themes/${name#custom:}.json" ] || return 0
      text=""
      IFS= read -r -d '' text < "$dir/themes/${name#custom:}.json"
      re='"base"[[:space:]]*:[[:space:]]*"([^"]*)"'
      [[ $text =~ $re ]] || return 0
      name=${BASH_REMATCH[1]}
      ;;
  esac
  case "$name" in
    light|light-*) printf 'light' ;;
    dark|dark-*) printf 'dark' ;;
  esac
}

# Prints light|dark. It also sets APPEARANCE_SOURCE to the step that answered:
# config, STATUSLINE_APPEARANCE, claude, tmux-client, TERM_THEME, tmux-COLORFGBG,
# COLORFGBG or default. A render calls it in a subshell, where the variable is lost;
# `--sources` calls it in this shell to read it.
resolve_appearance() {
  APPEARANCE_SOURCE=config
  case "$APPEARANCE" in
    light|dark) printf '%s' "$APPEARANCE"; return ;;
  esac

  APPEARANCE_SOURCE=STATUSLINE_APPEARANCE
  case "${STATUSLINE_APPEARANCE:-}" in
    light|dark) printf '%s' "$STATUSLINE_APPEARANCE"; return ;;
  esac

  APPEARANCE_SOURCE=claude
  local claude
  claude=$(claude_theme_appearance)
  case "$claude" in
    light|dark) printf '%s' "$claude"; return ;;
  esac

  if [ -n "${TMUX:-}" ]; then
    APPEARANCE_SOURCE=tmux-client
    local live
    live=$(tmux_client_theme)
    case "$live" in
      light|dark) printf '%s' "$live"; return ;;
    esac
  fi

  APPEARANCE_SOURCE=TERM_THEME
  case "${TERM_THEME:-}" in
    light|dark) printf '%s' "$TERM_THEME"; return ;;
  esac

  local result
  if [ -n "${TMUX:-}" ]; then
    APPEARANCE_SOURCE=tmux-COLORFGBG
    result=$(tmux_colorfgbg_verdict)
  else
    APPEARANCE_SOURCE=COLORFGBG
    result=$(parse_colorfgbg "${COLORFGBG:-}")
  fi
  case "$result" in
    light|dark) printf '%s' "$result"; return ;;
  esac

  APPEARANCE_SOURCE=default
  printf 'dark'
}
# <<< resolve_appearance

APPEARANCE_RESOLVED=$(resolve_appearance)

# ── Theme colors ─────────────────────────────────────────
# EVERY colour below is a 256-cube index (16-255) via 38;5;N / 48;5;N, and NEVER a
# base-16 code (30-37, 40-47, 90-97, 100-107). That distinction is the whole reason
# the chips used to be unreadable:
#
#   * base-16 codes are PALETTE SLOTS. The terminal profile decides what RGB each
#     one means. iTerm2's "Light" profile here maps `Ansi 15` — which `\033[97m`
#     selects — to #3C3835, a near-black. So "bold bright white" rendered as BLACK.
#   * cube indices 16-231 are FIXED RGB. `48;5;130` is #AF5F00 on every profile.
#
# The chips paired the two: a fixed brown background with a foreground the light
# profile had quietly turned near-black, giving #3C3835 on #AF5F00 — a contrast
# ratio of 2.1:1. The branch chip was worse: #3C3835 on #005F00 is 1.04:1, which is
# invisible, not merely hard to read. Both now clear WCAG AA (4.5:1) in both
# appearances, because both halves of every pair are fixed.
fg() { printf '\\033[38;5;%sm' "$1"; }
bg() { printf '\\033[48;5;%sm' "$1"; }

apply_theme() {
  B='\033[1m'
  R='\033[0m'
  # The dim attribute is rendered by blending toward the background, so on a light
  # ground it erases text rather than de-emphasising it. De-emphasis on light comes
  # from C_GRAY alone.
  if [ "$APPEARANCE_RESOLVED" = "light" ]; then D=''; else D='\033[2m'; fi

  if [ "$APPEARANCE_RESOLVED" = "light" ]; then
    # Muted mid-darks, not near-blacks. The first pass here used 22/23/94/124/90 and
    # read as harsh: those clear 6-13:1 on #FBF1C7 cream, which is far more contrast
    # than a status line needs and makes every segment shout. These sit at roughly
    # 3.5-4.8:1 — legible without the glare. The two signal colours (cost, critical
    # red) stay at the top of that band because they carry the numbers that matter.
    case "$THEME" in
      monochrome) C_CYAN=$(fg 238); C_GREEN=$(fg 245); C_YELLOW=$(fg 245)
                  C_RED=$(fg 238);  C_MAGENTA=$(fg 245); C_WHITE=$(fg 236)
                  C_GRAY=$(fg 248); C_ORANGE=$(fg 238) ;;
      minimal)    C_CYAN=$(fg 66);  C_GREEN=$(fg 65);  C_YELLOW=$(fg 137)
                  C_RED=$(fg 131);  C_MAGENTA=$(fg 96); C_WHITE=$(fg 240)
                  C_GRAY=$(fg 248); C_ORANGE=$(fg 173) ;;
      neon)       C_CYAN=$(fg 37);  C_GREEN=$(fg 35);  C_YELLOW=$(fg 172)
                  C_RED=$(fg 196);  C_MAGENTA=$(fg 163); C_WHITE=$(fg 236)
                  C_GRAY=$(fg 245); C_ORANGE=$(fg 202) ;;
      *)          C_CYAN=$(fg 30);  C_GREEN=$(fg 65);  C_YELLOW=$(fg 130)
                  C_RED=$(fg 160);  C_MAGENTA=$(fg 96); C_WHITE=$(fg 238)
                  C_GRAY=$(fg 245); C_ORANGE=$(fg 166) ;;
    esac
    # Chips invert on light: a pale tint carries dark text, rather than a saturated
    # block carrying white.
    BADGE_FG=$(fg 238)
    BG_BRANCH=$(bg 151)   # #afd7af pale green
    BG_ALERT=$(bg 217)    # #ffafaf pale red
    # Worktree chips are tinted per name — see pick_wt_bg. Pale enough that #444444
    # text clears 7:1 on every one of them.
    WT_PALETTE=(223 194 189 224 230 195 225 187 152 218 151 222 158 183 217 229 153 216)
    # Session-colour chips (see wt_chip_style). Pale fills, so the ink stays the
    # tier's usual dark 238 — every pair below clears 5.1:1.
    WT_INK=$(fg 238)
    WT_TOKEN_INDEX_MAP="red:216 orange:187 yellow:186 green:151 cyan:152 blue:153 purple:182 pink:224"
    BG_VIM_INSERT=$(bg 151); BG_VIM_NORMAL=$(bg 153)
    BG_VIM_VISUAL=$(bg 183); BG_VIM_REPLACE=$(bg 217); BG_VIM_OTHER=$(bg 252)
  else
    case "$THEME" in
      monochrome) C_CYAN=$(fg 231); C_GREEN=$(fg 250); C_YELLOW=$(fg 250)
                  C_RED=$(fg 231);  C_MAGENTA=$(fg 250); C_WHITE=$(fg 231)
                  C_GRAY=$(fg 244); C_ORANGE=$(fg 231) ;;
      minimal)    C_CYAN=$(fg 73);  C_GREEN=$(fg 71);  C_YELLOW=$(fg 179)
                  C_RED=$(fg 167);  C_MAGENTA=$(fg 139); C_WHITE=$(fg 252)
                  C_GRAY=$(fg 244); C_ORANGE=$(fg 173) ;;
      neon)       C_CYAN=$(fg 51);  C_GREEN=$(fg 46);  C_YELLOW=$(fg 226)
                  C_RED=$(fg 196);  C_MAGENTA=$(fg 201); C_WHITE=$(fg 231)
                  C_GRAY=$(fg 240); C_ORANGE=$(fg 208) ;;
      *)          C_CYAN=$(fg 80);  C_GREEN=$(fg 77);  C_YELLOW=$(fg 221)
                  C_RED=$(fg 203);  C_MAGENTA=$(fg 176); C_WHITE=$(fg 231)
                  C_GRAY=$(fg 244); C_ORANGE=$(fg 208) ;;
    esac
    BADGE_FG=$(fg 231)    # #ffffff fixed white, NOT \033[97m
    BG_BRANCH=$(bg 22)    # #005f00 — 12.4:1
    BG_ALERT=$(bg 160)    # #d70000 —  5.4:1
    # Saturated enough that #ffffff clears 4.5:1 on every one of them.
    WT_PALETTE=(130 22 24 53 88 58 23 90 94 25 55 28 61 89 29 95 54 18)
    # Session-colour chips (see wt_chip_style) INVERT the rule two lines up: the fills
    # are the tmux tab's BRIGHT colours, so the ink is dark, not $BADGE_FG white.
    # 238 (#444444) is not dark enough against them — it fails 4.5:1 on four of the
    # eight (measured: red 3.36, purple 3.59, blue 4.20, pink 4.50). 235 (#262626)
    # clears every one with 5.2:1 to spare; see the mapping table in wt_chip_style.
    WT_INK=$(fg 235)
    WT_TOKEN_INDEX_MAP="red:204 orange:215 yellow:221 green:78 cyan:80 blue:75 purple:141 pink:212"
    BG_VIM_INSERT=$(bg 28);  BG_VIM_NORMAL=$(bg 25)
    BG_VIM_VISUAL=$(bg 90);  BG_VIM_REPLACE=$(bg 124); BG_VIM_OTHER=$(bg 240)
  fi
  # Effort badges. Both halves are fixed, so one pair serves both appearances.
  BG_EFFORT_HIGH=$(bg 208); FG_EFFORT_HIGH=$(fg 235)    # #262626 on #ff8700 — 6.3:1
  BG_EFFORT_XHIGH=$(bg 160); FG_EFFORT_XHIGH=$(fg 231)  # #ffffff on #d70000 — 5.4:1
}
apply_theme

# ── Per-worktree chip colour ──────────────────────────────
# The chip used to be a single fixed brown for every session. With ~20 worktrees open
# at once that made the one field naming the session the least distinguishable thing
# on screen. Tinting it by name gives each worktree a stable colour that is the same
# in every pane and across restarts, so the chip becomes recognisable at a glance
# rather than something you have to read.
#
# Pure-bash so it costs no fork: statusline renders on every turn.
pick_wt_bg() {
  local s="$1" i h=0 ord
  for (( i = 0; i < ${#s}; i++ )); do
    printf -v ord '%d' "'${s:$i:1}"
    h=$(( (h * 31 + ord) % 1000003 ))
  done
  bg "${WT_PALETTE[$(( h % ${#WT_PALETTE[@]} ))]}"
}

# >>> tmux_owns_pane  (keep these markers: a test can extract the function)
# Succeeds when the tmux pane in $TMUX_PANE is what hosts this process. With no
# herdr pane in the environment that is today's test: TMUX and TMUX_PANE are set.
# With both set, the NEARER multiplexer wins: walk up from $$ (at most 32 steps)
# and stop at the first process that is either the tmux pane's shell
# (#{pane_pid}: tmux owns the pane) or one whose command is herdr (a herdr server
# or client: herdr owns it). Under herdr inside tmux the herdr server descends from
# the outer tmux pane, so that pane's shell is an ancestor too, only farther away.
# A tmux server's parent is pid 1, so under tmux inside herdr the walk meets the
# pane's shell before any herdr process. A walk that meets neither, or any read
# that fails, is not ownership: the colour falls back rather than show another
# window's.
tmux_owns_pane() {
  [ -n "${TMUX:-}" ] && [ -n "${TMUX_PANE:-}" ] || return 1
  [ -n "${HERDR_PANE_ID:-}" ] || return 0
  command -v tmux >/dev/null 2>&1 || return 1
  local pane_pid table owner
  pane_pid=$(tmux display -p -t "$TMUX_PANE" '#{pane_pid}' 2>/dev/null)
  case "$pane_pid" in ''|*[!0-9]*) return 1 ;; esac
  table=$(ps -axo pid=,ppid=,comm= 2>/dev/null) || return 1
  [ -n "$table" ] || return 1
  owner=$(printf '%s\n' "$table" | awk -v start="$$" -v pane="$pane_pid" '
    {
      pid = $1; ppid = $2; cmd = $3
      for (i = 4; i <= NF; i++) cmd = cmd " " $i
      sub(/.*\//, "", cmd)
      parent[pid] = ppid; name[pid] = cmd
    }
    END {
      cur = start
      for (step = 0; step < 32; step++) {
        if (cur == pane) { print "tmux"; exit }
        if (!(cur in parent)) break
        if (name[cur] == "herdr") { print "herdr"; exit }
        if (cur == parent[cur] || parent[cur] == "" || parent[cur] == 0) break
        cur = parent[cur]
      }
      print "none"
    }')
  [ "$owner" = "tmux" ]
}
# <<< tmux_owns_pane

# ── `wt:` chip colour — the SESSION's colour, not a hash of its name ──
# The chip names the same session the tmux tab names, so it should carry the same
# COLOUR. A hash of the worktree name cannot: it has no way to learn that this
# session is `cyan`. Measured on one live session: @cc_colour=cyan while the chip
# rendered 223, a pale peach. Two surfaces, two colours, one session.
#
# Resolution order, first hit wins:
#   1. tmux window option @cc_colour on THIS SESSION'S OWN window, resolved through
#      $TMUX_PANE. It is the LIVE truth — the tab reconciler rewrites it whenever the
#      session's colour changes, so a later `/color green` moves the chip too, and it
#      therefore outranks the env var below, which is written once at launch and never
#      again. Costs one fork per render (measured 5.9ms over 20 calls), paid knowingly:
#      a stale chip is worse than a few milliseconds.
#
#      `-t "$TMUX_PANE"` is NOT optional. An untargeted `show -wqv` resolves to the
#      attached client's ACTIVE window, which is whatever the user is LOOKING at —
#      measured from pane %91 in window @45 while the client was focused on @8:
#        tmux show -wqv       @cc_colour  -> ""      (window @8, another session's)
#        tmux show -wqv -t %91 @cc_colour  -> cyan    (window @45, this session's)
#      so the chip both read the wrong session and changed colour as the user switched
#      windows. `current_window()` in dotfiles/tmux/.tmux/scripts/claude-tab-colour.sh
#      documents the same trap: "resolve through TMUX_PANE rather than trusting 'the
#      current window' — with several clients attached to the same session those are
#      not always the same window." With $TMUX_PANE unset there is nothing to target,
#      so this path is SKIPPED rather than falling back to an untargeted read — that
#      fallback IS the bug.
#
#      Read with `show -wqv`, NOT `-wv`: on an option that was never set, `-wv` prints
#      "invalid option" and exits 1, while `-q` is silent and exits 0.
#   2. $CLAUDE_WT_COLOUR — exported by the sibling `wt` launcher. A shell read, no
#      fork, and the only source a session outside tmux has.
#   3. pick_wt_bg, untouched — with no token available the chip is exactly what it
#      is today.
#
# `default`, the empty string and any unrecognised value are NO OPINION at every step
# and fall through to the next one.
#
# Fills are the cube index nearest each `@thm_cc_cur_*` hex in the tmux theme
# (dotfiles/tmux/.tmux/scripts/theme.sh), so chip and tab read as one colour.
# Nearest is by redmean distance over the 216-colour cube; contrast is WCAG 2.1.
# target hex -> index -> that index's actual hex -> contrast against this tier's ink:
#
#   DARK tier, bright fills, ink 235 #262626 (all >= 4.5:1, min 5.22):
#     red    #ff6b81 -> 204 #ff5f87   5.22:1
#     orange #ff9f45 -> 215 #ffaf5f   8.32:1
#     yellow #f5d547 -> 221 #ffd75f  10.91:1
#     green  #6fdc8c ->  78 #5fd787   8.33:1
#     cyan   #4fd6e0 ->  80 #5fd7d7   8.78:1
#     blue   #6aa8ff ->  75 #5fafff   6.53:1
#     purple #b98bff -> 141 #af87ff   5.57:1
#     pink   #ff8ad1 -> 212 #ff87d7   6.99:1
#
#   LIGHT tier, pale fills, ink 238 #444444 (all >= 4.5:1, min 5.10):
#     red    #ffaf87 -> 216 #ffaf87   5.44:1  (exact)
#     orange #eacbad -> 187 #d7d7af   6.60:1
#     yellow #e1d099 -> 186 #d7d787   6.47:1
#     green  #b4dbaf -> 151 #afd7af   6.10:1
#     cyan   #afd8dd -> 152 #afd7d7   6.27:1
#     blue   #c0d2ea -> 153 #afd7ff   6.49:1  see note (a)
#     purple #dccae8 -> 182 #d7afd7   5.10:1  see note (b)
#     pink   #f0c5d7 -> 224 #ffd7d7   7.40:1
#
#   (a) 152 is 2 units nearer to light blue than 153 is (41.33 vs 43.48) but it is
#       ALSO cyan's near-exact match (9.34), and one index cannot be two tokens.
#       Cyan keeps it; blue takes the runner-up, which is the one that looks blue.
#   (b) 188 #d7d7d7 is nearest to light purple (36.98) and is an achromatic GREY — a
#       colourless "purple" chip defeats the point. The next, 189 #d7d7ff (43.39), is
#       a pale periwinkle indistinguishable from blue's 153. 182 (60.06) is the
#       nearest index that is recognisably purple and collides with nothing.
#
# Keeping every dark fill at its nearest index is what forced ink 235. Constraining
# the FILL to clear 4.5:1 against the tier's usual 238 instead would have moved dark
# red to 216 #ffaf87 (distance 25.5 -> 136.3 — that is the LIGHT tier's red), blue to
# 81 #5fd7ff (22.0 -> 95.5, a cyan) and purple to 147 #afafff (18.3 -> 73.9). Each
# would break the one property the chip exists for: matching the tab.
#
# Sets WT_CHIP_BG / WT_CHIP_FG as globals rather than printing, because the chip needs
# two escapes and the ink depends on which branch won — a token fill carries dark ink,
# the hashed fallback keeps $BADGE_FG. Both are read at render time, after apply_theme
# has run for the resolved appearance.
#
# Step 1 runs only when tmux owns THIS pane (tmux_owns_pane). Under herdr inside
# tmux, TMUX and TMUX_PANE are inherited from the outer tmux, and its window belongs
# to herdr, not to this session, so its @cc_colour is not this session's colour.
#
# Sets WT_CHIP_SOURCE to the step that answered: tmux, CLAUDE_WT_COLOUR or hash.
wt_chip_style() {
  local name="$1" tok='' pair=''
  WT_CHIP_SOURCE=hash

  if tmux_owns_pane && command -v tmux >/dev/null 2>&1; then
    tok=$(tmux show -wqv -t "$TMUX_PANE" @cc_colour 2>/dev/null)
    case "$tok" in
      red|blue|green|yellow|purple|orange|pink|cyan) WT_CHIP_SOURCE=tmux ;;
      *) tok='' ;;   # covers `default`, unset/empty, and anything this build predates
    esac
  fi

  if [ -z "$tok" ]; then
    case "${CLAUDE_WT_COLOUR:-}" in
      red|blue|green|yellow|purple|orange|pink|cyan) tok="$CLAUDE_WT_COLOUR"; WT_CHIP_SOURCE=CLAUDE_WT_COLOUR ;;
    esac
  fi

  if [ -n "$tok" ]; then
    for pair in $WT_TOKEN_INDEX_MAP; do
      case "$pair" in
        "$tok":*) WT_CHIP_BG=$(bg "${pair#*:}"); WT_CHIP_FG="$WT_INK"; return ;;
      esac
    done
  fi

  WT_CHIP_SOURCE=hash
  WT_CHIP_BG=$(pick_wt_bg "$name")
  WT_CHIP_FG="$BADGE_FG"
}

# ── Icon table ────────────────────────────────────────────
# One entry per segment that has BOTH a Nerd Font glyph and a plain-text fallback.
# Add new pairs here and call `icon_or "$ICON_X" "TEXT"` at the render site — do not
# branch on $ICONS_NERD_FONT inline.
#
# Only Material Design (`nf-md-*`) glyphs are used: they are the best-covered set
# across patched fonts. Font Awesome (`nf-fa-*`) and Octicons (`nf-oct-*`) codepoints
# were measured rendering as BLANK on 0xProto Nerd Font, which is indistinguishable
# from a broken segment.
#
# Glyphs that are plain Unicode or emoji (⎇ U+2387, ↻ U+21BB, 🤖 U+1F916, ⟳ U+27F3, ⚡)
# are NOT in this table: they render in any modern font and are always on.
ICON_RAM='󰍛'  # U+F035B nf-md-memory

# Return the Nerd Font glyph when the user has opted in, else the plain-text label.
# Callers always follow the result with exactly one space, so `󰍛 1.1G` and `RAM 1.1G`
# are spaced identically.
icon_or() {
  if [ "$ICONS_NERD_FONT" = "true" ]; then
    printf '%s' "$1"
  else
    printf '%s' "$2"
  fi
}

# ── Helpers ───────────────────────────────────────────────
color_for_pct() {
  local p=$1
  if [ "$p" -lt 40 ]; then   printf '%s' "$C_GREEN"
  elif [ "$p" -lt 70 ]; then printf '%s' "$C_YELLOW"
  elif [ "$p" -lt 90 ]; then printf '%s' "$C_ORANGE"
  else                       printf '%s' "$C_RED"
  fi
}

# Bar FILLS get the vivid ramp; labels keep the muted one above. A `█` run is a solid
# block several columns wide, so saturation reads there without the glare it causes on
# thin text strokes — which is the whole reason the two are separate functions. On a
# light ground these sit around 2.4-3.4:1, deliberately below the text threshold: they
# are a magnitude you scan, not a value you read, and the number beside them is what
# carries the precision.
bar_color_for_pct() {
  local p=$1
  if [ "$APPEARANCE_RESOLVED" = "light" ]; then
    if [ "$p" -lt 40 ]; then   fg 34    # vivid green
    elif [ "$p" -lt 70 ]; then fg 172   # vivid amber
    elif [ "$p" -lt 90 ]; then fg 202   # vivid orange
    else                       fg 196   # vivid red
    fi
  else
    if [ "$p" -lt 40 ]; then   fg 46
    elif [ "$p" -lt 70 ]; then fg 226
    elif [ "$p" -lt 90 ]; then fg 208
    else                       fg 196
    fi
  fi
}

# Plan bars keep a cool hue family so they stay distinguishable from the context bar
# at a glance, rather than both ramping through the same green-to-red.
plan_bar_color_for_pct() {
  local p=$1
  if [ "$APPEARANCE_RESOLVED" = "light" ]; then
    if [ "$p" -lt 50 ]; then   fg 37    # vivid teal
    elif [ "$p" -lt 75 ]; then fg 32    # vivid blue
    elif [ "$p" -lt 90 ]; then fg 202   # vivid orange
    else                       fg 196   # vivid red
    fi
  else
    if [ "$p" -lt 50 ]; then   fg 51
    elif [ "$p" -lt 75 ]; then fg 33
    elif [ "$p" -lt 90 ]; then fg 208
    else                       fg 196
    fi
  fi
}

plan_color_for_pct() {
  local p=$1
  if [ "$APPEARANCE_RESOLVED" = "light" ]; then
    if [ "$p" -lt 50 ]; then   fg 66    # muted teal
    elif [ "$p" -lt 75 ]; then fg 61    # muted indigo
    elif [ "$p" -lt 90 ]; then fg 166   # orange
    else                       fg 160   # red
    fi
  else
    if [ "$p" -lt 50 ]; then   fg 73    # teal
    elif [ "$p" -lt 75 ]; then fg 68    # blue
    elif [ "$p" -lt 90 ]; then fg 172   # orange
    else                       fg 203   # red
    fi
  fi
}

repeat_char() {
  local n=$1 ch=$2
  [ "$n" -le 0 ] && return
  # Pure bash, not `tr`: GNU tr is byte-oriented and writes only the first byte
  # of a multibyte character like █, so every bar rendered as � on Linux.
  local out="" i
  for ((i = 0; i < n; i++)); do out+="$ch"; done
  printf '%s' "$out"
}

# Convert ISO 8601 timestamp to human-friendly countdown
countdown() {
  local reset_ts="$1"
  [ -z "$reset_ts" ] && return

  local reset_epoch

  # Claude Code sends resets_at as a Unix epoch integer; the plan-limits API sends an
  # ISO 8601 string. Both reach here, so accept both. An all-digits value is already
  # an epoch and needs no date(1) at all — parsing it as ISO silently returned nothing,
  # which is why the ↻ countdowns stopped appearing.
  case "$reset_ts" in
    ''|*[!0-9]*)
      # Strip fractional seconds and timezone suffix for parsing
      local clean="${reset_ts%%.*}"
      clean="${clean%%Z}"
      clean="${clean%%+*}"

      # macOS date -jf; fall back to GNU date -d
      # API returns UTC timestamps — parse in UTC to avoid local timezone offset
      reset_epoch=$(TZ=UTC date -jf "%Y-%m-%dT%H:%M:%S" "$clean" +%s 2>/dev/null)
      if [ -z "$reset_epoch" ]; then
        reset_epoch=$(date -d "$reset_ts" +%s 2>/dev/null)
      fi
      ;;
    *) reset_epoch="$reset_ts" ;;
  esac
  [ -z "$reset_epoch" ] && return

  local now diff h m
  now=$(date +%s)
  diff=$((reset_epoch - now))
  [ "$diff" -le 0 ] && { printf "now"; return; }

  h=$((diff / 3600))
  m=$(((diff % 3600) / 60))

  if [ "$h" -ge 24 ]; then
    printf "%dd%dh" $((h / 24)) $((h % 24))
  elif [ "$h" -gt 0 ]; then
    printf "%dh%dm" "$h" "$m"
  else
    printf "%dm" "$m"
  fi
}

# Format token count as human-readable (e.g., 184320 → 184k, 1000000 → 1M)
fmt_tokens() {
  local t=$1
  [ -z "$t" ] || [ "$t" = "null" ] || [ "$t" -eq 0 ] 2>/dev/null && return
  if [ "$t" -ge 1000000 ] 2>/dev/null; then
    local m=$((t / 1000000))
    local remainder=$(( (t % 1000000) / 100000 ))
    if [ "$remainder" -gt 0 ]; then
      printf "%d.%dM" "$m" "$remainder"
    else
      printf "%dM" "$m"
    fi
  else
    local k=$((t / 1000))
    printf "%dk" "$k"
  fi
}

# Format memory in KB as human-readable (e.g., 1048576 → 1.0G, 850000 → 830M)
fmt_mem() {
  local kb=$1
  if [ "$kb" -ge 1048576 ] 2>/dev/null; then
    # GB range. The tenths digit is (remainder * 10 / 1GB) — NOT remainder/104857,
    # which rounds up to 10 in the top ~6 KB of every gigabyte and prints "1.10G".
    local gb=$((kb / 1048576))
    local tenths=$(( (kb % 1048576) * 10 / 1048576 ))
    printf "%d.%dG" "$gb" "$tenths"
  elif [ "$kb" -ge 1024 ] 2>/dev/null; then
    # MB range
    local mb=$((kb / 1024))
    printf "%dM" "$mb"
  else
    printf "%dk" "$kb"
  fi
}

# Is this command line a Claude Code ENTRYPOINT process?
#
# A substring test for "claude" is not good enough: the statusline itself runs as
# `bash ~/.claude/statusline-command.sh` (and under a shell snapshot in
# `~/.claude/shell-snapshots/`), so "claude" appears in the path of the very first
# process we look at. The old matcher therefore always matched at depth 0 and
# measured the statusline script's own shell — a few megabytes — never Claude Code.
#
# Match on argv[0] instead, which is the executable actually being run:
#   claude / /usr/local/bin/claude / .../ClaudeCode.app/Contents/MacOS/claude   → basename "claude"
#   /Users/x/.local/share/claude/versions/2.1.220 --session-id ...              → native versioned launcher
#   node .../@anthropic-ai/claude-code/cli.js                                   → npm install; argv[0] is the interpreter
# and reject anything where "claude" only shows up inside a path:
#   /bin/zsh -c source ~/.claude/shell-snapshots/snapshot-zsh-....sh            → basename "zsh"
#   bash ~/.claude/statusline-command.sh                                        → basename "bash"
#   op run --environment ... -- claude --dangerously-skip-permissions           → basename "op" (a launcher, not Claude)
is_claude_entrypoint() {
  local cmd=$1
  [ -n "$cmd" ] || return 1

  # argv[0] is the first whitespace-delimited token; its basename is the executable.
  local argv0=${cmd%% *}
  case "${argv0##*/}" in
    claude) return 0 ;;
  esac

  # npm/bun install: the interpreter runs the package's entry script.
  case "$cmd" in
    *@anthropic-ai/claude-code*) return 0 ;;
  esac

  # Native installer: argv[0] is a bare version directory under .../share/claude/versions/.
  case "$argv0" in
    */claude/versions/*) return 0 ;;
  esac

  return 1
}

# Find the Claude Code process PID by walking up the process tree from this script.
# Returns nothing (exit 1) when no Claude Code entrypoint is an ancestor — the caller
# then omits the memory segment rather than reporting some unrelated process.
find_claude_pid() {
  local pid=$$
  local max_depth=10
  local depth=0
  while [ "$pid" -gt 1 ] 2>/dev/null && [ "$depth" -lt "$max_depth" ]; do
    if is_claude_entrypoint "$(ps -o command= -p "$pid" 2>/dev/null)"; then
      printf '%s' "$pid"
      return 0
    fi
    # Walk to parent; stop if it is missing or self-referential.
    # Declare-and-assign in one statement: a bare `local ppid` re-declared on the
    # second iteration makes zsh echo "ppid=<value>" onto stdout, which would end up
    # concatenated into this function's result.
    local ppid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
    if [ -z "$ppid" ] || [ "$ppid" = "$pid" ]; then
      break
    fi
    pid=$ppid
    depth=$((depth + 1))
  done
  return 1
}

# Sum resident set size (KB) across a PID and every descendant of it.
#
# Claude Code is not one process. The entrypoint forks helpers — on a real session
# here: main 680M plus two children at 249M and 252M, so ~1180M actual against a
# 680M single-process reading. Reporting only the entrypoint understates what the
# tool costs by roughly half, which is the opposite of what this segment is for.
#
# Takes ONE `ps -eo pid,ppid,rss` snapshot and walks the tree inside awk. Spawning
# a `ps` per process would cost a fork per descendant on every statusline render,
# which runs on every prompt.
#
# CAVEAT: summing RSS double-counts memory shared between the processes — mapped
# shared libraries most of all — so the figure is a slight OVERESTIMATE, not a
# precise proportional-set-size measurement. That is the accepted trade-off: this
# segment answers "what is Claude Code costing me in RAM", where the whole tree is
# the honest answer, rather than "how big is one process", where it is not. Getting
# a true PSS needs per-process page-table introspection that macOS does not expose
# cheaply to a shell script running on every prompt.
#
# Prints nothing when the root PID is not in the snapshot; the caller falls back.
tree_rss_kb() {
  local root=$1
  [ -n "$root" ] || return 1
  ps -eo pid,ppid,rss 2>/dev/null | awk -v root="$root" '
    # Skip the header and any malformed row.
    $1 !~ /^[0-9]+$/ { next }
    {
      rss[$1] = $3
      kids[$2] = kids[$2] " " $1
    }
    END {
      if (!(root in rss)) exit 0   # unknown PID → print nothing, caller falls back
      # Breadth-first walk from root. seen[] is the cycle/visited guard: a PID is
      # counted at most once even if ps reports a parent loop (or a PID reparents
      # mid-snapshot), so the sum can never runaway or double-count a process.
      total = rss[root] + 0
      seen[root] = 1
      queue[0] = root
      n = 1
      for (i = 0; i < n; i++) {
        k = split(kids[queue[i]], c, " ")
        for (j = 1; j <= k; j++) {
          if (c[j] != "" && !(c[j] in seen)) {
            seen[c[j]] = 1
            total += rss[c[j]] + 0
            queue[n++] = c[j]
          }
        }
      }
      print total
    }
  '
}

# ── --sources: which source answered, then stop ──────────
# Under herdr nothing reports the terminal's theme or the window's /color, so the
# fallbacks below answer. This says so ONCE, when asked, never on a render.
if [ "$SOURCES_ONLY" = "1" ]; then
  resolve_appearance >/dev/null
  case "$APPEARANCE_SOURCE" in
    config)                theme_from="the appearance config key" ;;
    STATUSLINE_APPEARANCE) theme_from="STATUSLINE_APPEARANCE" ;;
    claude)                theme_from="Claude Code's theme setting" ;;
    tmux-client)           theme_from="the tmux client showing this pane" ;;
    TERM_THEME)            theme_from="TERM_THEME" ;;
    tmux-COLORFGBG)        theme_from="tmux's session COLORFGBG" ;;
    COLORFGBG)             theme_from="COLORFGBG" ;;
    *)                     theme_from="the dark default" ;;
  esac
  printf 'theme: %s (%s)\n' "$theme_from" "$APPEARANCE_RESOLVED"

  wt_chip_style ""
  case "$WT_CHIP_SOURCE" in
    tmux)             chip_from="this tmux window's @cc_colour" ;;
    CLAUDE_WT_COLOUR) chip_from="CLAUDE_WT_COLOUR ($CLAUDE_WT_COLOUR)" ;;
    *)                chip_from="a hash of the worktree name" ;;
  esac
  printf 'chip: %s\n' "$chip_from"

  if [ -n "${HERDR_PANE_ID:-}" ] && ! tmux_owns_pane; then
    case "$APPEARANCE_SOURCE" in
      TERM_THEME|tmux-COLORFGBG|COLORFGBG|default)
        printf '%s\n' "Under herdr the status line cannot read a terminal theme or follow /color; the theme comes from TERM_THEME or COLORFGBG (else dark) and the worktree chip from CLAUDE_WT_COLOUR." ;;
      *)
        printf '%s\n' "Under herdr the worktree chip cannot follow /color; it comes from CLAUDE_WT_COLOUR." ;;
    esac
  fi
  exit 0
fi

# ── Extract session data (single jq call) ─────────────────
# Set first: when jq fails on the whole input it assigns nothing, and an inherited
# variable must not answer.
EFFORT_LEVEL=""
eval "$(printf '%s' "$input" | jq -r '
  def s(v): if v == null then "" else (v | tostring) end;
  def n(v): if v == null then "0" else (v | tostring) end;
  def b(v): if v == true then "true" else "false" end;
  # Everything downstream compares with `[ -ge ]` and `$(( ))`, which are integer-only.
  # Claude Code sends percentages as floats — `56.99999999999999` — and every one of
  # those tests then fails with "integer expression expected", taking the whole plan
  # section down silently. Round at the boundary so the rest of the script keeps its
  # integer assumption.
  def i(v): if v == null then "" else (v | tonumber | round | tostring) end;
  # `context_window.current_usage` used to be a number and is now an object of token
  # buckets. `tostring` on it produced `{input_tokens:2,...}`, which reached arithmetic
  # and errored. Context occupancy is the three INPUT buckets; output_tokens is not
  # resident in the window.
  def usage(v):
    if v == null then "0"
    elif (v | type) == "object" then
      ([v.input_tokens, v.cache_creation_input_tokens, v.cache_read_input_tokens]
       | map(numbers) | add // 0 | tostring)
    else (v | tostring) end;
  "MODEL=\(s(.model.display_name) | @sh)",
  "MODEL_ID=\(s(.model.id) | @sh)",
  # Anything but a lowercase word is dropped; \\z, unlike $, also refuses a trailing newline.
  "EFFORT_LEVEL=\(try (.effort.level | if type == "string" and test("\\A[a-z]+\\z") then . else "" end) catch "" | @sh)",
  "COST=\(n(.cost.total_cost_usd))",
  "PCT=\(n(.context_window.used_percentage) | split(".")[0])",
  "CWD=\(s(.cwd) | @sh)",
  "DURATION_MS=\(n(.cost.total_duration_ms))",
  "CTX_MAX_TOKENS=\(n(.context_window.context_window_size))",
  "CURRENT_USAGE=\(usage(.context_window.current_usage))",
  # Output tokens ARE counted by Claude Code when it decides to auto-compact, so the
  # auto-compact measure adds them back; the plain occupancy above stays input-only.
  "CURRENT_OUTPUT=\(.context_window.current_usage | if type == "object" then (.output_tokens | numbers) // 0 else 0 end | tostring)",
  # Settings layers live under the project root, which is not always the cwd.
  "PROJECT_DIR=\(s(.workspace.project_dir // .cwd) | @sh)",
  "TOTAL_INPUT_TOKENS=\(n(.context_window.total_input_tokens))",
  "SESSION_ID=\(s(.session_id) | @sh)",
  "FIVE_HR=\(i(.rate_limits.five_hour.used_percentage) | @sh)",
  "SEVEN_DAY=\(i(.rate_limits.seven_day.used_percentage) | @sh)",
  "FIVE_HR_RESET=\(s(.rate_limits.five_hour.resets_at) | @sh)",
  "SEVEN_DAY_RESET=\(s(.rate_limits.seven_day.resets_at) | @sh)",
  "WORKTREE_NAME_NATIVE=\(s(.worktree.name) | @sh)",
  "WORKTREE_BRANCH_NATIVE=\(s(.worktree.branch) | @sh)",
  "EXCEEDS_200K=\(b(.exceeds_200k_tokens))",
  "AGENT_NAME=\(s(.agent.name) | @sh)",
  "SESSION_NAME=\(s(.session_name) | @sh)",
  "LINES_ADDED=\(n(.cost.total_lines_added))",
  "LINES_REMOVED=\(n(.cost.total_lines_removed))",
  "VIM_MODE=\(s(.vim.mode) | @sh)"
' 2>/dev/null)"

# ── claudish routing detection ────────────────────────────
# claudish proxies Claude Code to a non-Anthropic provider (Qwen/GLM/Kimi/...).
# It exports CLAUDISH_ACTIVE_MODEL_NAME (always) and CLAUDISH_TOKEN_FILE
# (claudish >= 7.29); either alone is sufficient proof. When routed, the
# session spends the PROVIDER's subscription, so every Anthropic plan number
# below describes an account this session is not touching.
CLAUDISH_ROUTED=0
if [ -n "${CLAUDISH_ACTIVE_MODEL_NAME:-}" ] || [ -n "${CLAUDISH_TOKEN_FILE:-}" ]; then
  CLAUDISH_ROUTED=1
  # Drop Claude Code's native rate_limits. Blanking here (rather than gating the
  # renderer) also means the reset countdowns below cost nothing, and section 11's
  # own emptiness check keeps the separator logic honest — no dangling "|".
  # The API poll is gated separately: blanking alone would TRIGGER it.
  FIVE_HR=""
  SEVEN_DAY=""
  FIVE_HR_RESET=""
  SEVEN_DAY_RESET=""
fi

# ── Shorten model name (with provider detection) ─────────
MODEL_PREFIX=""
case "$MODEL_ID" in
  */*)
    # OpenRouter / external provider: extract provider and model
    PROVIDER="${MODEL_ID%%/*}"
    MODEL_SLUG="${MODEL_ID#*/}"
    # Some IDs have nested slashes (e.g., x-ai/grok-3-mini)
    # Use the last segment as model name
    MODEL_NAME="${MODEL_SLUG##*/}"

    # Map provider to short prefix
    case "$PROVIDER" in
      x-ai|xai)       MODEL_PREFIX="xai" ;;
      google)          MODEL_PREFIX="ggl" ;;
      openai)          MODEL_PREFIX="oai" ;;
      meta-llama|meta) MODEL_PREFIX="meta" ;;
      deepseek)        MODEL_PREFIX="ds" ;;
      mistralai)       MODEL_PREFIX="mist" ;;
      minimax)         MODEL_PREFIX="mmax" ;;
      moonshot)        MODEL_PREFIX="kimi" ;;
      zhipu)           MODEL_PREFIX="glm" ;;
      amazon)          MODEL_PREFIX="amz" ;;
      cohere)          MODEL_PREFIX="co" ;;
      qwen)            MODEL_PREFIX="qwen" ;;
      *)               MODEL_PREFIX="$PROVIDER" ;;
    esac

    # Clean up model name: strip provider prefix, version suffixes
    MODEL_SHORT="$MODEL_NAME"
    ;;
  claude-opus*|*opus*)       MODEL_SHORT="Opus" ;;
  claude-sonnet*|*sonnet*)   MODEL_SHORT="Sonnet" ;;
  claude-haiku*|*haiku*)     MODEL_SHORT="Haiku" ;;
  *)
    # Fallback to display_name shortening
    case "$MODEL" in
      *"Opus"*)    MODEL_SHORT="Opus" ;;
      *"Sonnet"*)  MODEL_SHORT="Sonnet" ;;
      *"Haiku"*)   MODEL_SHORT="Haiku" ;;
      *)           MODEL_SHORT="$MODEL" ;;
    esac
    ;;
esac

# ── Format cost ───────────────────────────────────────────
COST_FMT=$(printf '%.2f' "${COST:-0}")

# ── Format duration (two most significant units) ─────────
TOTAL_SECS=$(( ${DURATION_MS:-0} / 1000 ))
DAYS=$((TOTAL_SECS / 86400))
HOURS=$(((TOTAL_SECS % 86400) / 3600))
MINS=$(((TOTAL_SECS % 3600) / 60))
SECS=$((TOTAL_SECS % 60))
if [ "$DAYS" -gt 0 ]; then
  DURATION="${DAYS}d${HOURS}h"
elif [ "$HOURS" -gt 0 ]; then
  DURATION="${HOURS}h${MINS}m"
elif [ "$MINS" -gt 0 ]; then
  DURATION="${MINS}m${SECS}s"
else
  DURATION="${SECS}s"
fi

# ── Git branch + worktree detection ──────────────────────
BRANCH=""
WORKTREE_NAME=""

# Use native worktree fields from stdin first
if [ -n "$WORKTREE_NAME_NATIVE" ]; then
  WORKTREE_NAME="$WORKTREE_NAME_NATIVE"
  [ -n "$WORKTREE_BRANCH_NATIVE" ] && BRANCH="$WORKTREE_BRANCH_NATIVE"
fi

# Fall back to git detection if native fields are empty
if [ -z "$WORKTREE_NAME" ] && [ -n "$CWD" ] && cd "$CWD" 2>/dev/null && git rev-parse --git-dir >/dev/null 2>&1; then
  [ -z "$BRANCH" ] && BRANCH=$(git branch --show-current 2>/dev/null)
  [ -z "$BRANCH" ] && BRANCH=$(git rev-parse --short HEAD 2>/dev/null)

  GIT_DIR=$(git rev-parse --git-dir 2>/dev/null)
  GIT_COMMON=$(git rev-parse --git-common-dir 2>/dev/null)
  GIT_DIR=$(cd "$GIT_DIR" 2>/dev/null && pwd)
  GIT_COMMON=$(cd "$GIT_COMMON" 2>/dev/null && pwd)

  if [ "$GIT_DIR" != "$GIT_COMMON" ]; then
    WORKTREE_NAME=$(basename "$CWD")
  fi
elif [ -z "$BRANCH" ] && [ -n "$CWD" ] && cd "$CWD" 2>/dev/null && git rev-parse --git-dir >/dev/null 2>&1; then
  BRANCH=$(git branch --show-current 2>/dev/null)
  [ -z "$BRANCH" ] && BRANCH=$(git rev-parse --short HEAD 2>/dev/null)
fi

# ── Compaction count detection ────────────────────────────
COMPACTION_COUNT=0
if [ -n "$SESSION_ID" ] && [ "${TOTAL_INPUT_TOKENS:-0}" -gt 0 ] 2>/dev/null; then
  TOKEN_CACHE="$HOME/.claude/.statusline-token-cache-${SESSION_ID}"
  # Format: "prev_tokens compaction_count"
  CACHE_LINE=$(cat "$TOKEN_CACHE" 2>/dev/null || echo "0 0")
  PREV_TOKENS=$(printf '%s' "$CACHE_LINE" | awk '{print $1}')
  COMPACTION_COUNT=$(printf '%s' "$CACHE_LINE" | awk '{print $2}')
  COMPACTION_COUNT=${COMPACTION_COUNT:-0}

  if [ "${PREV_TOKENS:-0}" -gt 0 ] && [ "$TOTAL_INPUT_TOKENS" -lt "$PREV_TOKENS" ] 2>/dev/null; then
    COMPACTION_COUNT=$((COMPACTION_COUNT + 1))
  fi
  printf '%s %s\n' "$TOTAL_INPUT_TOKENS" "$COMPACTION_COUNT" > "$TOKEN_CACHE"
fi

# ── Auto-compact window ───────────────────────────────────
# Claude Code compacts at its auto-compact WINDOW, which can sit far below the model's
# context window: 1M Opus with a 400k window showed `36%` here while Claude Code said
# `3% until auto-compact`. Stdin carries no auto-compact field, so the window is
# resolved the way Claude Code resolves it (read from the 2.1.312 binary):
#
#   1. $CLAUDE_CODE_AUTO_COMPACT_WINDOW — `400k`, `1m`, bare digits; clamped to
#      100000..1000000. Beats every settings file and survives auto-compact being off.
#   2. DISABLE_AUTO_COMPACT / DISABLE_COMPACT truthy → no window.
#   3. Settings layers, user → project → local → policy, last wins. A layer with a
#      top-level `autoCompactWindow` resets the per-model map built by earlier layers;
#      a layer with only `modelSettings` merges into it. The model's own entry beats
#      the top-level value. `"auto"` or any non-integer counts as unset.
#      `autoCompactEnabled: false` in .claude.json → no window.
#   4. W = min(W, context window); W >= context window prints nothing.
#
# Not reachable from a status-line child: the `--settings` flag layer (Claude Code's
# argv is not ours to read) and the server-tuned `"auto"` window. With either in play
# the bar uses the settings-file value (or the model window when there is none), which
# may differ from Claude Code's window in either direction.

# Prints a window in tokens from a CLAUDE_CODE_AUTO_COMPACT_WINDOW value; nothing when
# it does not parse. Pure bash — bash 3.2 has no ${v,,}, so case globs do the folding.
parse_autocompact_env() {
  local v=$1 num mult=1 w
  case "$v" in
    *[kK]) num=${v%?}; mult=1000 ;;
    *[mM]) num=${v%?}; mult=1000000 ;;
    *)     num=$v ;;
  esac
  case "$num" in ''|*[!0-9]*) return ;; esac
  # More than 10 digits is past any clamp below; skip the arithmetic that would overflow.
  if [ "${#num}" -gt 10 ]; then
    w=1000000
  else
    w=$(( 10#$num * mult ))
  fi
  [ "$w" -lt 100000 ] && w=100000
  [ "$w" -gt 1000000 ] && w=1000000
  printf '%s' "$w"
}

is_truthy() {
  case "$1" in 1|[tT][rR][uU][eE]|[yY][eE][sS]|[oO][nN]) return 0 ;; esac
  return 1
}

# Prints the settings-derived window (before the context-window clamp), or nothing.
# ONE jq call over every layer. Missing or unreadable layers are read as /dev/null,
# which fails `fromjson` and drops out, so a broken file never errors the render.
autocompact_from_settings() {
  local user="$1" project="$2" local_="$3" policy="$4" global="$5" f
  for f in user project local_ policy global; do
    [ -r "${!f}" ] || printf -v "$f" '%s' /dev/null
  done
  jq -n -r \
    --rawfile u "$user" --rawfile p "$project" --rawfile l "$local_" \
    --rawfile m "$policy" --rawfile g "$global" --arg model "$MODEL_ID" '
    def obj: try (fromjson | if type == "object" then . else null end) catch null;
    # Canonical model id: lowercase, no [1m], no Bedrock region/vendor prefix or
    # -vN:M suffix, no Vertex @date or trailing -YYYYMMDD.
    def canon: ascii_downcase | gsub("\\[1m\\]"; "") | sub("^.*anthropic\\."; "")
      | sub("-v[0-9]+(:[0-9]+)?$"; "") | sub("@[0-9]{8}$"; "") | sub("-[0-9]{8}$"; "");
    if (($g | obj) // {} | .autoCompactEnabled) == false then empty else
      reduce ([$u, $p, $l, $m][] | obj | select(. != null)) as $s ({d: null, by: {}};
        (if $s.autoCompactWindow != null then .d = $s.autoCompactWindow | .by = {} else . end)
        | if ($s.modelSettings | type) == "object" then
            reduce ($s.modelSettings | to_entries[]
                    | select((.value | type) == "object" and .value.autoCompactWindow != null)) as $e
              (.; .by[$e.key] = $e.value.autoCompactWindow)
          else . end)
      | ($model | canon) as $cm
      # An exact key beats a canonical one; per-model beats top-level.
      | (.by[$model] // .by[$cm]
         // ([.by | to_entries[] | select(.key | canon == $cm) | .value][0])
         // .d) as $w
      | select(($w | type) == "number")
      | select($w == ($w | floor) and $w > 0)
      | [$w, 1000000000] | min | tostring
    end
  ' 2>/dev/null
}

# Prints the effective auto-compact window W, or nothing when no window below the
# context window applies. Env reads are free and never cached; the settings read is
# cached per session, keyed on the model, project, every layer's size and mtime, and
# whether .claude.json turns auto-compact off.
resolve_autocompact_window() {
  local ctx="${CTX_MAX_TOKENS:-0}" w=""
  [ "$ctx" -gt 0 ] 2>/dev/null || return 0

  if [ -n "${CLAUDE_CODE_AUTO_COMPACT_WINDOW:-}" ]; then
    w=$(parse_autocompact_env "$CLAUDE_CODE_AUTO_COMPACT_WINDOW")
  fi

  if [ -z "$w" ]; then
    is_truthy "${DISABLE_AUTO_COMPACT:-}" && return 0
    is_truthy "${DISABLE_COMPACT:-}" && return 0
    command -v jq >/dev/null 2>&1 || return 0

    local cfg="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
    local user="$cfg/settings.json"
    local project="" local_=""
    if [ -n "$PROJECT_DIR" ]; then
      project="$PROJECT_DIR/.claude/settings.json"
      local_="$PROJECT_DIR/.claude/settings.local.json"
    fi
    local policy="/etc/claude-code/managed-settings.json"
    case "$OSTYPE" in darwin*) policy="/Library/Application Support/ClaudeCode/managed-settings.json" ;; esac
    local global="${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"

    # .claude.json is large (hundreds of KB) and rewritten constantly, so its mtime
    # would miss the cache on most renders. Grep it every render instead, key the cache
    # on the 0/1 answer, and hand it to jq only when the one value that matters is there.
    local global_in=/dev/null acoff=0
    if grep -q '"autoCompactEnabled"[[:space:]]*:[[:space:]]*false' "$global" 2>/dev/null; then
      global_in=$global
      acoff=1
    fi

    # ONE stat call for the signature in the common case: name, size and mtime per
    # layer, so a same-second edit still changes it. Missing files print nothing, and
    # the name is in every record, so "A missing, B present" never collides with the
    # reverse. $OSTYPE only picks which dialect to try first: Homebrew's gnubin puts GNU
    # stat ahead of BSD's on macOS, and busybox has `-c` but no `--printf`. An empty
    # answer while a layer exists means the dialect was wrong; try the other one.
    local sig="" files=("$user" "$policy") f any=0
    [ -n "$project" ] && files+=("$project" "$local_")
    for f in "${files[@]}"; do [ -e "$f" ] && { any=1; break; }; done
    if [ "$any" -eq 1 ]; then
      case "$OSTYPE" in
        darwin*|*bsd*)
          sig=$(stat -n -f '%N:%z:%m;' "${files[@]}" 2>/dev/null)
          [ -z "$sig" ] && sig=$(stat -c '%n:%s:%Y;' "${files[@]}" 2>/dev/null) ;;
        *)
          sig=$(stat -c '%n:%s:%Y;' "${files[@]}" 2>/dev/null)
          [ -z "$sig" ] && sig=$(stat -n -f '%N:%z:%m;' "${files[@]}" 2>/dev/null) ;;
      esac
    fi
    # Still empty while a layer exists: the measurement failed, so a match would be a
    # constant signature, not an unchanged one. Neither trust the cache nor write it.
    local measured=1
    [ "$any" -eq 1 ] && [ -z "$sig" ] && measured=0
    sig="${MODEL_ID}|${PROJECT_DIR}|acoff=${acoff}|${sig}"
    sig=${sig//$'\t'/ }
    sig=${sig//$'\n'/ }

    local cache="" hit=0 cached_sig cached_w
    if [ -n "$SESSION_ID" ] && [ "$measured" -eq 1 ]; then
      cache="$HOME/.claude/.statusline-acw-cache-${SESSION_ID}"
      if [ -r "$cache" ] && IFS=$'\t' read -r cached_sig cached_w < "$cache" 2>/dev/null \
         && [ "$cached_sig" = "$sig" ]; then
        w=$cached_w
        hit=1
      fi
    fi

    if [ "$hit" -eq 0 ]; then
      w=$(autocompact_from_settings "$user" "$project" "$local_" "$policy" "$global_in")
      [ -n "$cache" ] && { printf '%s\t%s\n' "$sig" "$w" > "$cache"; } 2>/dev/null
    fi
  fi

  case "$w" in ''|*[!0-9]*) return 0 ;; esac
  [ "$w" -gt "$ctx" ] && w=$ctx
  [ "$w" -ge "$ctx" ] && return 0
  printf '%s' "$w"
}

# ── Plan usage fallback (API poll when native fields absent OR resets missing) ──
# Claude Code's native rate_limits input provides used_percentage but omits resets_at,
# so fetch from OAuth API whenever percentages or reset timestamps are missing.
#
# Skipped entirely under claudish: the poll asks api.anthropic.com about the
# Anthropic account, which this session is not spending, and it WRITES
# .statusline-usage-cache.json — so letting it run would also leave a stale cache
# for the user's real Anthropic sessions to read.
if [ "$CLAUDISH_ROUTED" -eq 0 ] && { { [ -z "$FIVE_HR" ] && [ -z "$SEVEN_DAY" ]; } || { [ -z "$FIVE_HR_RESET" ] && [ -z "$SEVEN_DAY_RESET" ]; }; }; then
  USAGE_CACHE="$HOME/.claude/.statusline-usage-cache.json"
  CACHE_TTL=60
  NEED_REFRESH=0
  if [ ! -f "$USAGE_CACHE" ]; then
    NEED_REFRESH=1
  else
    CACHE_MTIME=$(stat -f %m "$USAGE_CACHE" 2>/dev/null || stat -c %Y "$USAGE_CACHE" 2>/dev/null || echo 0)
    NOW_TS=$(date +%s)
    [ $((NOW_TS - CACHE_MTIME)) -gt "$CACHE_TTL" ] && NEED_REFRESH=1
  fi

  if [ "$NEED_REFRESH" -eq 1 ]; then
    (
      TOKEN=$(security find-generic-password -s "Claude Code-credentials" -w 2>/dev/null | jq -r '.claudeAiOauth.accessToken // empty' 2>/dev/null)
      if [ -z "$TOKEN" ]; then
        TOKEN=$(cat "$HOME/.claude/.credentials" 2>/dev/null | jq -r '.claudeAiOauth.accessToken // empty' 2>/dev/null)
      fi
      if [ -n "$TOKEN" ]; then
        curl -s --max-time 3 \
          -H "Accept: application/json" \
          -H "Content-Type: application/json" \
          -H "Authorization: Bearer $TOKEN" \
          -H "anthropic-beta: oauth-2025-04-20" \
          "https://api.anthropic.com/api/oauth/usage" > "${USAGE_CACHE}.tmp" 2>/dev/null
        # Only overwrite cache if response contains valid usage data (not an error)
        if jq -e '.five_hour.utilization // .seven_day.utilization' "${USAGE_CACHE}.tmp" >/dev/null 2>&1; then
          mv "${USAGE_CACHE}.tmp" "$USAGE_CACHE"
        else
          rm -f "${USAGE_CACHE}.tmp"
        fi
      fi
    ) &
  fi

  # Only fill missing fields — don't clobber fresh native values with stale cache data
  if [ -f "$USAGE_CACHE" ]; then
    [ -z "$FIVE_HR" ]         && FIVE_HR=$(jq -r '.five_hour.utilization // empty' "$USAGE_CACHE" 2>/dev/null | cut -d. -f1)
    [ -z "$SEVEN_DAY" ]       && SEVEN_DAY=$(jq -r '.seven_day.utilization // empty' "$USAGE_CACHE" 2>/dev/null | cut -d. -f1)
    [ -z "$FIVE_HR_RESET" ]   && FIVE_HR_RESET=$(jq -r '.five_hour.resets_at // empty' "$USAGE_CACHE" 2>/dev/null)
    [ -z "$SEVEN_DAY_RESET" ] && SEVEN_DAY_RESET=$(jq -r '.seven_day.resets_at // empty' "$USAGE_CACHE" 2>/dev/null)
  fi
fi

# ── Compute reset countdowns ────────────────────────────
FIVE_HR_CD=""
SEVEN_DAY_CD=""
if [ -n "$FIVE_HR_RESET" ]; then
  FIVE_HR_CD=$(countdown "$FIVE_HR_RESET")
fi
if [ -n "$SEVEN_DAY_RESET" ]; then
  SEVEN_DAY_CD=$(countdown "$SEVEN_DAY_RESET")
fi

# ── Separator ─────────────────────────────────────────────
SEP="${C_GRAY}|${R}"

# ── Build output (section-gated with smart separators) ────
# Sections are collected rather than concatenated, because the wrapper at the bottom
# has to split on section boundaries. Splitting a pre-joined string would cut through
# the middle of an escape sequence and leak `[38;5;80m` into the visible output.
#
# SECTION_LABELS runs parallel to SECTIONS. A non-empty label marks a section that
# gets its OWN line with a padded gutter when the statusline wraps, so that every
# labelled section's content starts at the same column. Only the bars carry one:
# they are the wide, visually heavy rows, and lining their left edges up is what
# turns a ragged wrap into something scannable. An empty label means "pack me".
SECTIONS=()
SECTION_LABELS=()

append_section() {
  SECTIONS+=("$1")
  SECTION_LABELS+=("")
}

append_labeled_section() {
  SECTION_LABELS+=("$1")
  SECTIONS+=("$2")
}

# ── 1. Model name (+ effort level, session name if present) ──
if [ "$SHOW_MODEL" = "true" ]; then
  # Effort qualifies the model, so it sits against the name rather than taking a section.
  # The levels from high up spend more, so they grow louder: a badge, and at max the name too.
  EFFORT_SUFFIX=""
  C_NAME="$C_CYAN"
  if [ "$SHOW_EFFORT" = "true" ] && [ -n "$EFFORT_LEVEL" ]; then
    # Short codes keep the segment narrow; a level with no code shows as the full word.
    case "$EFFORT_LEVEL" in
      low)    EFFORT_CODE="l" ;;
      medium) EFFORT_CODE="m" ;;
      high)   EFFORT_CODE="h" ;;
      xhigh)  EFFORT_CODE="xh" ;;
      max)    EFFORT_CODE="mx" ;;
      *)      EFFORT_CODE="$EFFORT_LEVEL" ;;
    esac
    case "$EFFORT_LEVEL" in
      high)
        EFFORT_SUFFIX=" ${BG_EFFORT_HIGH}${FG_EFFORT_HIGH}${B} ${EFFORT_CODE} ${R}" ;;
      xhigh|max)
        EFFORT_SUFFIX=" ${BG_EFFORT_XHIGH}${FG_EFFORT_XHIGH}${B} ${EFFORT_CODE} ${R}"
        if [ "$EFFORT_LEVEL" = "max" ]; then C_NAME="$C_RED"; fi ;;
      *)
        EFFORT_SUFFIX="${C_GRAY}·${EFFORT_CODE}${R}" ;;
    esac
  fi
  if [ -n "$MODEL_PREFIX" ]; then
    MODEL_SECTION="${C_MAGENTA}${MODEL_PREFIX}${C_GRAY}@${R}${B}${C_NAME}${MODEL_SHORT}${R}${EFFORT_SUFFIX}"
  else
    MODEL_SECTION="${B}${C_NAME}* ${MODEL_SHORT}${R}${EFFORT_SUFFIX}"
  fi
  if [ "$SHOW_SESSION_NAME" = "true" ] && [ -n "$SESSION_NAME" ]; then
    MODEL_SECTION="${MODEL_SECTION} ${C_GRAY}${D}${SESSION_NAME}${R}"
  fi
  append_section "$MODEL_SECTION"
fi

# ── 2. Agent indicator (if in subagent) ───────────────────
if [ "$SHOW_AGENT" = "true" ] && [ -n "$AGENT_NAME" ]; then
  append_section "${C_CYAN}→${AGENT_NAME}${R}"
fi

# ── 3+4. Git branch / worktree name — exactly ONE chip ───
# In a linked worktree the two chips said the same thing twice, because a worktree
# directory is conventionally named after its branch:
#   * Opus | worktree-mcp-failed-auth | wt:mcp-failed-auth | …
# So: linked worktree → worktree chip only; main worktree → branch chip only
# (WORKTREE_NAME is empty there, so no worktree chip has ever rendered).
#
# The branch chip is suppressed by whether the worktree chip is ACTUALLY RENDERED,
# not merely by WORKTREE_NAME being set. With `sections.worktree: false` the worktree
# chip is off, so the branch chip must come back — gating on WORKTREE_NAME alone would
# leave that user with no git context at all.
#
# Trade-off, deliberate: when a worktree's directory name differs from its branch
# (worktree `mcp-failed-auth` checked out on `feature/xyz`), only the directory name is
# shown and the branch is hidden.
WORKTREE_CHIP=0
if [ "$SHOW_WORKTREE" = "true" ] && [ -n "$WORKTREE_NAME" ]; then
  WORKTREE_CHIP=1
fi

if [ "$SHOW_BRANCH" = "true" ] && [ -n "$BRANCH" ] && [ "$WORKTREE_CHIP" -eq 0 ]; then
  append_section "${BG_BRANCH}${BADGE_FG} ${BRANCH} ${R}"
fi

if [ "$WORKTREE_CHIP" -eq 1 ]; then
  wt_chip_style "$WORKTREE_NAME"
  append_section "${WT_CHIP_BG}${B}${WT_CHIP_FG} wt:${WORKTREE_NAME} ${R}"
fi

# ── 5. Vim mode (if active) ───────────────────────────────
if [ "$SHOW_VIM" = "true" ] && [ -n "$VIM_MODE" ]; then
  case "$VIM_MODE" in
    INSERT)  VIM_CH="I"; VIM_BG="$BG_VIM_INSERT" ;;
    NORMAL)  VIM_CH="N"; VIM_BG="$BG_VIM_NORMAL" ;;
    VISUAL)  VIM_CH="V"; VIM_BG="$BG_VIM_VISUAL" ;;
    REPLACE) VIM_CH="R"; VIM_BG="$BG_VIM_REPLACE" ;;
    *)       VIM_CH="${VIM_MODE:0:1}"; VIM_BG="$BG_VIM_OTHER" ;;
  esac
  append_section "${VIM_BG}${B}${BADGE_FG} ${VIM_CH} ${R}"
fi

# ── 6. Cost (adaptive) ────────────────────────────────────
if [ "$SHOW_COST" = "true" ]; then
  COST_NUM=$(printf '%.2f' "${COST:-0}" 2>/dev/null)
  # Compare with integer arithmetic: $2.00 threshold → 200 cents
  COST_CENTS=$(printf '%.0f' "$(printf '%s' "${COST:-0}" | awk '{printf "%.0f", $1 * 100}')" 2>/dev/null)
  COST_CENTS=${COST_CENTS:-0}

  if [ "$COST_CENTS" -gt 200 ] 2>/dev/null; then
    # Full form: show cost with optional velocity indicator
    # Velocity: compare cost with last render using cache
    VELOCITY=""
    if [ -n "$SESSION_ID" ]; then
      COST_CACHE="$HOME/.claude/.statusline-cost-cache-${SESSION_ID}"
      PREV_DATA=$(cat "$COST_CACHE" 2>/dev/null || echo "0 0")
      PREV_COST=$(printf '%s' "$PREV_DATA" | awk '{print $1}')
      PREV_TIME=$(printf '%s' "$PREV_DATA" | awk '{print $2}')
      NOW_TS=$(date +%s)
      printf '%s %s\n' "$COST_CENTS" "$NOW_TS" > "$COST_CACHE"

      if [ "${PREV_COST:-0}" -gt 0 ] && [ "${PREV_TIME:-0}" -gt 0 ] 2>/dev/null; then
        ELAPSED=$((NOW_TS - PREV_TIME))
        if [ "$ELAPSED" -gt 0 ] && [ "$COST_CENTS" -gt "$PREV_COST" ] 2>/dev/null; then
          DELTA=$((COST_CENTS - PREV_COST))
          # Rate in cents-per-minute
          RATE=$(( (DELTA * 60) / ELAPSED ))
          if [ "$RATE" -gt 0 ] 2>/dev/null; then
            VELOCITY=" ${C_YELLOW}↑${R}"
          fi
        fi
      fi
    fi
    append_section "${C_YELLOW}\$${COST_FMT}${R}${VELOCITY}"
  else
    # Short form
    append_section "${C_YELLOW}\$${COST_FMT}${R}"
  fi
fi

# ── 7. Duration ───────────────────────────────────────────
if [ "$SHOW_DURATION" = "true" ]; then
  append_section "${C_MAGENTA}${DURATION}${R}"
fi

# ── 8. RAM usage (Claude Code process tree, resident set) ──────
# Rendered as `RAM 1.1G`, or `󰍛 1.1G` when `icons.nerd_font` is on. The text label
# is deliberately "RAM", not "MEM": in this product's context "memory" reads as
# LLM/agentic memory (MEMORY.md, mnemex) rather than process RAM. The config key
# stays `memory` / SHOW_MEMORY for back-compat with existing
# ~/.claude/statusline-config.json files.
#
# The figure covers the entrypoint AND all its descendants (see tree_rss_kb) —
# Claude Code runs several processes, and the entrypoint alone is about half the
# real total. Falls back to the single-process RSS if the tree walk comes back
# empty, and renders nothing if that is empty too.
if [ "$SHOW_MEMORY" = "true" ]; then
  CLAUDE_PID=""
  if [ -n "$SESSION_ID" ]; then
    PID_CACHE="$HOME/.claude/.statusline-pid-cache-${SESSION_ID}"
    CLAUDE_PID=$(cat "$PID_CACHE" 2>/dev/null)
    # Re-validate the cached PID: it must still be alive AND still be a Claude Code
    # entrypoint. Liveness alone is not enough — caches written by older versions of
    # this script hold the statusline's own shell PID, and PIDs get recycled.
    if [ -n "$CLAUDE_PID" ] && ! is_claude_entrypoint "$(ps -o command= -p "$CLAUDE_PID" 2>/dev/null)"; then
      CLAUDE_PID=""
      rm -f "$PID_CACHE"
    fi
  fi
  if [ -z "$CLAUDE_PID" ]; then
    CLAUDE_PID=$(find_claude_pid)
    if [ -n "$CLAUDE_PID" ] && [ -n "$SESSION_ID" ]; then
      printf '%s\n' "$CLAUDE_PID" > "$PID_CACHE"
    fi
  fi
  if [ -n "$CLAUDE_PID" ]; then
    MEM_KB=$(tree_rss_kb "$CLAUDE_PID" | tr -d ' ')
    # Fail soft: an empty or zero tree walk falls back to the entrypoint alone.
    if [ -z "$MEM_KB" ] || ! [ "$MEM_KB" -gt 0 ] 2>/dev/null; then
      MEM_KB=$(ps -o rss= -p "$CLAUDE_PID" 2>/dev/null | tr -d ' ')
    fi
    if [ -n "$MEM_KB" ] && [ "$MEM_KB" -gt 0 ] 2>/dev/null; then
      MEM_FMT=$(fmt_mem "$MEM_KB")
      RAM_LABEL=$(icon_or "$ICON_RAM" "RAM")
      append_section "${C_CYAN}${D}${RAM_LABEL} ${MEM_FMT}${R}"
    fi
  fi
fi

# ── 9. Diff stats ─────────────────────────────────────────
# Two independent signals, rendered as icon-prefixed chips:
#   🤖 +N/-M  — lines Claude edited/wrote in this conversation (.cost.total_lines_*)
#   ⎇ +N/-M  — uncommitted tracked changes in the worktree (git diff --shortstat)
# The two glyphs pair semantically: 🤖 (U+1F916) = lines the AI wrote, ⎇ = uncommitted
# git changes. The previous ✨ was decorative and carried no meaning; the robot says
# "this came from the agent". 🤖 is double-width, exactly as ✨ was, so the chip's
# column alignment is unchanged.
# The git chip uses U+2387 (BRANCHING), plain Unicode — deliberately NOT a Powerline
# branch glyph (U+E0A0), which lives in the private use area and needs a Nerd Font.
# Each chip appears only when its counts are non-zero.
# The git chip is also omitted when cwd is not in a git repository.
if [ "$SHOW_DIFF" = "true" ]; then
  # Git-side stats: read uncommitted tracked changes from `git diff --shortstat`.
  # Silently yields zeros when cwd is not a git repo OR git is not on PATH.
  GIT_LINES_ADDED=0
  GIT_LINES_REMOVED=0
  if [ -n "$CWD" ] && cd "$CWD" 2>/dev/null && git rev-parse --git-dir >/dev/null 2>&1; then
    GIT_SHORTSTAT=$(git diff --shortstat 2>/dev/null)
    # Format: " N files changed, A insertions(+), D deletions(-)"
    # Either insertions or deletions may be absent.
    GIT_LINES_ADDED=$(printf '%s' "$GIT_SHORTSTAT" | sed -n 's/.*[^0-9]\([0-9][0-9]*\) insertion.*/\1/p')
    GIT_LINES_REMOVED=$(printf '%s' "$GIT_SHORTSTAT" | sed -n 's/.*[^0-9]\([0-9][0-9]*\) deletion.*/\1/p')
    GIT_LINES_ADDED=${GIT_LINES_ADDED:-0}
    GIT_LINES_REMOVED=${GIT_LINES_REMOVED:-0}
  fi

  DIFF_SECTION=""

  # Session chip (AI edits so far this conversation)
  if [ "${LINES_ADDED:-0}" -gt 0 ] 2>/dev/null || [ "${LINES_REMOVED:-0}" -gt 0 ] 2>/dev/null; then
    DIFF_SECTION="${C_CYAN}🤖${R} ${C_GREEN}+${LINES_ADDED:-0}${R}${C_GRAY}/${R}${C_RED}-${LINES_REMOVED:-0}${R}"
  fi

  # Git chip (uncommitted worktree diff)
  if [ "$GIT_LINES_ADDED" -gt 0 ] 2>/dev/null || [ "$GIT_LINES_REMOVED" -gt 0 ] 2>/dev/null; then
    GIT_CHIP="${C_YELLOW}⎇${R} ${C_GREEN}+${GIT_LINES_ADDED}${R}${C_GRAY}/${R}${C_RED}-${GIT_LINES_REMOVED}${R}"
    if [ -n "$DIFF_SECTION" ]; then
      DIFF_SECTION="${DIFF_SECTION}  ${GIT_CHIP}"
    else
      DIFF_SECTION="$GIT_CHIP"
    fi
  fi

  [ -n "$DIFF_SECTION" ] && append_section "$DIFF_SECTION"
fi

# ── 10. Context bar (always visible, adaptive width) ──────
if [ "$SHOW_CONTEXT_BAR" = "true" ]; then
  # Against the auto-compact window, PCT is how far toward the compaction trigger the
  # session is: T = W − min(maxOutput, 20000) − 13000 = W − 33000 for every current
  # Claude model, and Claude Code counts output tokens toward it. The result equals
  # 100 minus Claude Code's own "N% until auto-compact".
  ACW=""
  [ "$CONTEXT_AUTOCOMPACT" = "true" ] && ACW=$(resolve_autocompact_window)
  if [ -n "$ACW" ]; then
    ACW_TRIGGER=$((ACW - 33000))
    [ "$ACW_TRIGGER" -gt 0 ] || ACW=""
    # Arithmetic below needs integers; anything else keeps today's measure.
    case "${CURRENT_USAGE:-0}${CURRENT_OUTPUT:-0}" in *[!0-9]*) ACW="" ;; esac
  fi
  if [ -n "$ACW" ]; then
    ACW_USED=$(( ${CURRENT_USAGE:-0} + ${CURRENT_OUTPUT:-0} ))
    PCT=$(( (ACW_USED * 100 + ACW_TRIGGER / 2) / ACW_TRIGGER ))
    [ "$PCT" -lt 0 ] && PCT=0
  fi

  BAR_COLOR=$(color_for_pct "$PCT")       # the % label — muted, meant to be read
  BAR_FILL=$(bar_color_for_pct "$PCT")    # the █ run — vivid, meant to be scanned
  CTX_USED_TOKENS="${CURRENT_USAGE:-0}"
  [ -n "$ACW" ] && CTX_USED_TOKENS=$ACW_USED
  CTX_USED_FMT=$(fmt_tokens "$CTX_USED_TOKENS")
  CTX_MAX_FMT=$(fmt_tokens "$CTX_MAX_TOKENS")

  # Compaction indicator with count
  COMPACT_IND=""
  if [ "${COMPACTION_COUNT:-0}" -gt 1 ] 2>/dev/null; then
    COMPACT_IND=" ${C_MAGENTA}${B}⟳×${COMPACTION_COUNT}${R}"
  fi

  # Context window size indicator (shows when exceeding nominal size)
  # Suppressed against an auto-compact window: its `400k|1M` label already names 1M.
  EXCEEDS_IND=""
  if [ "$EXCEEDS_200K" = "true" ] && [ -z "$ACW" ]; then
    ctx_label=$(fmt_tokens "$CTX_MAX_TOKENS")
    EXCEEDS_IND=" ${C_RED}${B}${ctx_label:-200k}+${R}"
  fi

  # Adaptive bar width: short bar when low, full bar when high
  if [ "${PCT:-0}" -gt 50 ] 2>/dev/null; then
    CUR_BAR_W=$CTX_BAR_WIDTH      # full width (default 12)
  else
    CUR_BAR_W=6                    # compact width
  fi

  CTX_F=$((PCT * CUR_BAR_W / 100))
  [ "$CTX_F" -gt "$CUR_BAR_W" ] && CTX_F=$CUR_BAR_W
  CTX_E=$((CUR_BAR_W - CTX_F))

  # Percentage label — background highlight when critical (≥80%)
  if [ "${PCT:-0}" -ge 80 ] 2>/dev/null; then
    PCT_LABEL="${BG_ALERT}${B}${BADGE_FG} ${PCT}% ${R}"
  else
    PCT_LABEL="${BAR_COLOR}${PCT}%${R}"
  fi

  CTX_SECTION="${BAR_FILL}$(repeat_char "$CTX_F" '█')${C_GRAY}$(repeat_char "$CTX_E" '░')${R} ${PCT_LABEL}"

  # Token count in full form. Against an auto-compact window the size label is always
  # shown, `400k|1M`, so the bar never reads as a share of the whole model window;
  # above 50% it gains the used count: `355k/400k|1M`.
  if [ -n "$ACW" ]; then
    ACW_LABEL="$(fmt_tokens "$ACW")|${CTX_MAX_FMT}"
    if [ "$PCT" -gt 50 ] && [ -n "$CTX_USED_FMT" ]; then
      ACW_LABEL="${CTX_USED_FMT}/${ACW_LABEL}"
    fi
    CTX_SECTION="${CTX_SECTION} ${C_GRAY}${D}${ACW_LABEL}${R}"
  elif [ "${PCT:-0}" -gt 50 ] 2>/dev/null && [ -n "$CTX_USED_FMT" ] && [ -n "$CTX_MAX_FMT" ]; then
    CTX_SECTION="${CTX_SECTION} ${C_GRAY}${D}${CTX_USED_FMT}/${CTX_MAX_FMT}${R}"
  fi

  CTX_SECTION="${CTX_SECTION}${COMPACT_IND}"

  if [ "${PCT:-0}" -ge 80 ] 2>/dev/null; then
    CTX_SECTION="${CTX_SECTION} ${C_RED}${B}⚡${R}"
  fi

  CTX_SECTION="${CTX_SECTION}${EXCEEDS_IND}"

  append_labeled_section "ctx" "$CTX_SECTION"
fi

# ── 11. Plan limits (always bar, adaptive width) ──────────
if [ "$SHOW_PLAN_LIMITS" = "true" ] && { [ -n "$FIVE_HR" ] || [ -n "$SEVEN_DAY" ]; }; then
  FIVE_HR=${FIVE_HR:-0}
  SEVEN_DAY=${SEVEN_DAY:-0}
  if [ "$FIVE_HR" -gt 0 ] || [ "$SEVEN_DAY" -gt 0 ] 2>/dev/null; then
    FH_C=$(plan_color_for_pct "$FIVE_HR")
    SD_C=$(plan_color_for_pct "$SEVEN_DAY")

    # Adaptive bar width: short when both low, full when either high
    if [ "${FIVE_HR:-0}" -gt 40 ] || [ "${SEVEN_DAY:-0}" -gt 40 ] 2>/dev/null; then
      PLAN_W=$PLAN_BAR_WIDTH      # full width (default 10)
    else
      PLAN_W=5                     # compact width
    fi

    N_5H=$((FIVE_HR * PLAN_W / 100))
    N_7D=$((SEVEN_DAY * PLAN_W / 100))
    [ "$N_5H" -gt "$PLAN_W" ] && N_5H=$PLAN_W
    [ "$N_7D" -gt "$PLAN_W" ] && N_7D=$PLAN_W

    MIN_N=$N_5H; MAX_N=$N_7D; MID_CH='▄'
    if [ "$N_5H" -gt "$N_7D" ]; then
      MIN_N=$N_7D; MAX_N=$N_5H; MID_CH='▀'
    fi
    N_BOTH=$MIN_N
    N_MID=$((MAX_N - MIN_N))
    N_EMPTY=$((PLAN_W - MAX_N))

    MAX_P=$FIVE_HR
    [ "${SEVEN_DAY:-0}" -gt "$MAX_P" ] && MAX_P=$SEVEN_DAY
    P_COLOR=$(plan_bar_color_for_pct "$MAX_P")

    PBAR="${P_COLOR}$(repeat_char "$N_BOTH" '█')$(repeat_char "$N_MID" "$MID_CH")${R}${C_GRAY}${D}$(repeat_char "$N_EMPTY" '-')${R}"

    # 5h label — background highlight when critical (≥80%)
    if [ "${FIVE_HR:-0}" -ge 80 ] 2>/dev/null; then
      FH_LABEL="${BG_ALERT}${B}${BADGE_FG} 5h:${FIVE_HR}% ${R}"
    else
      FH_LABEL="${FH_C}${D}5h${R}${FH_C}:${FIVE_HR}%${R}"
    fi
    if [ -n "$FIVE_HR_CD" ]; then
      if [ "${FIVE_HR:-0}" -ge 100 ] 2>/dev/null; then
        # Rate-limited: countdown is primary info — red background highlight
        FH_LABEL="${FH_LABEL} ${BG_ALERT}${B}${BADGE_FG} ↻${FIVE_HR_CD} ${R}"
      elif [ "${FIVE_HR:-0}" -ge 80 ] 2>/dev/null; then
        # Critical: orange/yellow countdown — visible but not alarming
        FH_LABEL="${FH_LABEL} ${C_ORANGE}${B}↻${FIVE_HR_CD}${R}"
      else
        FH_LABEL="${FH_LABEL} ${C_GRAY}${D}↻${FIVE_HR_CD}${R}"
      fi
    fi

    # 7d label — background highlight when critical (≥80%)
    if [ "${SEVEN_DAY:-0}" -ge 80 ] 2>/dev/null; then
      SD_LABEL="${BG_ALERT}${B}${BADGE_FG} 7d:${SEVEN_DAY}% ${R}"
    else
      SD_LABEL="${SD_C}${D}7d${R}${SD_C}:${SEVEN_DAY}%${R}"
    fi
    if [ -n "$SEVEN_DAY_CD" ]; then
      if [ "${SEVEN_DAY:-0}" -ge 100 ] 2>/dev/null; then
        # Rate-limited: countdown is primary info — red background highlight
        SD_LABEL="${SD_LABEL} ${BG_ALERT}${B}${BADGE_FG} ↻${SEVEN_DAY_CD} ${R}"
      elif [ "${SEVEN_DAY:-0}" -ge 80 ] 2>/dev/null; then
        # Critical: orange/yellow countdown — visible but not alarming
        SD_LABEL="${SD_LABEL} ${C_ORANGE}${B}↻${SEVEN_DAY_CD}${R}"
      else
        SD_LABEL="${SD_LABEL} ${C_GRAY}${D}↻${SEVEN_DAY_CD}${R}"
      fi
    fi

    append_labeled_section "plan" "${PBAR} ${FH_LABEL} ${SD_LABEL}"
  fi
fi

# ── 12. claudish provider plan limits ─────────────────────
# Replacement for section 11 when the session is proxied: the ACTIVE provider's
# own plan windows, read from claudish's per-session token file.
#
# Shape (claudish writes this; absent on every provider today, so the common
# case must render NOTHING — no placeholder, no dangling separator):
#   "plan": { "label": "GLM Coding Plan",
#             "windows": [ { "id": "5h", "used_pct": 78,
#                            "resets_at": "2026-08-03T18:00:00Z" } ] }
#
# The window list is arbitrary-length with arbitrary ids — a provider may expose
# one window, three, or none, and nothing here assumes "5h"/"7d".
if [ "$SHOW_PLAN_LIMITS" = "true" ] && [ "$SHOW_CLAUDISH_PLAN" = "true" ] \
   && [ "$CLAUDISH_ROUTED" -eq 1 ] && [ -n "${CLAUDISH_TOKEN_FILE:-}" ] \
   && [ -f "$CLAUDISH_TOKEN_FILE" ] && command -v jq >/dev/null 2>&1; then

  CL_PLAN_LABEL=$(jq -r '.plan.label // empty' "$CLAUDISH_TOKEN_FILE" 2>/dev/null)
  # One TSV row per window: id, integer percent, resets_at.
  CL_PLAN_ROWS=$(jq -r '
    (.plan.windows // [])[]
    | select(type == "object")
    | select(.used_pct != null)
    | [ (.id // "?"), (.used_pct | tostring | split(".")[0]), (.resets_at // "") ]
    | @tsv
  ' "$CLAUDISH_TOKEN_FILE" 2>/dev/null)

  if [ -n "$CL_PLAN_ROWS" ]; then
    CL_LABELS=""
    CL_MAX_PCT=0

    # Heredoc, not a pipe: a piped `while read` runs in a subshell and would
    # discard CL_LABELS/CL_MAX_PCT on exit.
    CL_TAB=$(printf '\t')
    while IFS="$CL_TAB" read -r w_id w_pct w_reset; do
      [ -z "$w_id" ] && continue
      # Skip anything non-numeric rather than let arithmetic below explode.
      case "$w_pct" in ''|*[!0-9]*) continue ;; esac

      [ "$w_pct" -gt "$CL_MAX_PCT" ] 2>/dev/null && CL_MAX_PCT=$w_pct

      W_C=$(plan_color_for_pct "$w_pct")
      # Same critical highlight rule as the Anthropic labels (≥80%).
      if [ "$w_pct" -ge 80 ] 2>/dev/null; then
        W_LABEL="${BG_ALERT}${B}${BADGE_FG} ${w_id}:${w_pct}% ${R}"
      else
        W_LABEL="${W_C}${D}${w_id}${R}${W_C}:${w_pct}%${R}"
      fi

      if [ -n "$w_reset" ]; then
        W_CD=$(countdown "$w_reset")
        if [ -n "$W_CD" ]; then
          if [ "$w_pct" -ge 100 ] 2>/dev/null; then
            W_LABEL="${W_LABEL} ${BG_ALERT}${B}${BADGE_FG} ↻${W_CD} ${R}"
          elif [ "$w_pct" -ge 80 ] 2>/dev/null; then
            W_LABEL="${W_LABEL} ${C_ORANGE}${B}↻${W_CD}${R}"
          else
            W_LABEL="${W_LABEL} ${C_GRAY}${D}↻${W_CD}${R}"
          fi
        fi
      fi

      if [ -n "$CL_LABELS" ]; then
        CL_LABELS="${CL_LABELS} ${W_LABEL}"
      else
        CL_LABELS="$W_LABEL"
      fi
    done <<CLAUDISH_PLAN_EOF
$CL_PLAN_ROWS
CLAUDISH_PLAN_EOF

    if [ -n "$CL_LABELS" ]; then
      # One bar for the most-consumed window — the Anthropic segment likewise
      # colors its bar by the max of its two series, and an N-series overlay
      # would not generalize to an arbitrary window count.
      if [ "$CL_MAX_PCT" -gt 40 ] 2>/dev/null; then
        CL_W=$PLAN_BAR_WIDTH
      else
        CL_W=5
      fi
      CL_F=$((CL_MAX_PCT * CL_W / 100))
      [ "$CL_F" -gt "$CL_W" ] && CL_F=$CL_W
      CL_E=$((CL_W - CL_F))
      CL_BAR_C=$(plan_bar_color_for_pct "$CL_MAX_PCT")
      CL_BAR="${CL_BAR_C}$(repeat_char "$CL_F" '█')${R}${C_GRAY}${D}$(repeat_char "$CL_E" '-')${R}"

      CL_SECTION="${CL_BAR} ${CL_LABELS}"
      # The provider's own plan name becomes the gutter label when wrapped, so it
      # reads as a row heading rather than a prefix glued to the bar. Falls back to
      # "plan" when claudish gives no label.
      append_labeled_section "${CL_PLAN_LABEL:-plan}" "$CL_SECTION"
    fi
  fi
fi

# ── Wrap to the terminal width ────────────────────────────
# Claude Code prints every line the command emits, each indented 2 columns — verified
# by feeding it a 3-line script and reading the rendered pane back. So going multi-line
# needs no cooperation from the host beyond emitting more newlines.
#
# $COLUMNS carries the LIVE terminal width. Claude Code injects it per render: it is
# absent from the claude process's own environment (`ps -Ewww`) yet present in this
# child at the current pane width, so it tracks resizes rather than freezing at launch.
shopt -s extglob

# Columns the string occupies once printf has eaten the escapes. Escapes are still in
# their literal `\033[…m` two-character-backslash form here, which is why the pattern
# matches a literal backslash.
#
# 🤖 (U+1F916) and ⚡ (U+26A1) carry emoji presentation and take two columns each;
# every other non-ASCII character the script emits (→ ↑ ↻ ⟳ ⎇ █ ░ ▀ ·) is one column.
# Nerd Font glyphs are counted as one, which is how iTerm2 renders the Material
# Design range — worst case that under-counts a segment by a column, which costs a
# slightly early wrap and never a broken escape.
# Each wide glyph is removed with its own FULL-STRING pattern, never a bracket set.
# `${s//[🤖⚡]/}` looks like a character class and is a BYTE class: it deletes any byte
# appearing in the UTF-8 encoding of either glyph. 🤖 is F0 9F A4 96 and ⚡ is E2 9A A1,
# and █ ░ ▀ all begin E2 — so every block character in a bar was being eaten and
# counted as double-width. The context bar measured 43 columns instead of 30 and the
# plan bar 59 instead of 48, which made the wrapper split lines on wide terminals that
# had room to spare.
# >>> display_width  (test-statusline.ts extracts between these markers — keep them)
display_width() {
  local stripped="${1//\\033\[*([0-9;])m/}"
  local n=${#stripped} w=${#stripped} t
  t=${stripped//🤖/}; w=$(( w + n - ${#t} ))
  t=${stripped//⚡/}; w=$(( w + n - ${#t} ))
  printf '%s' "$w"
}
# <<< display_width

TERM_COLS=${COLUMNS:-80}
# 2 for Claude Code's indent, 1 so a full-width line cannot trip the terminal's own
# auto-wrap and split an escape sequence across rows.
BUDGET=$((TERM_COLS - 3))
[ "$BUDGET" -lt 20 ] && BUDGET=20

SEP_WIDTH=3   # " | "

# Widths are computed once; display_width forks nothing but the loop runs per render.
SEC_W=()
for section in "${SECTIONS[@]}"; do
  SEC_W+=("$(display_width "$section")")
done

# Both layouts get built and `layout` decides between them. Under the default `auto`
# the gutter is worth a column of labels but NOT an extra ROW, so it is taken only when
# it does not increase the line count. In practice that means it rarely fires: packing
# both bars onto one shared row is usually a line cheaper than giving each its own.
# `layout: "aligned"` is the opt-in for people who want the columns lined up and are
# happy to spend the row.

# ── Layout A: plain greedy, no labels ──
PLAIN=()
CUR=""
CUR_W=0
for idx in "${!SECTIONS[@]}"; do
  w=${SEC_W[$idx]}
  if [ -z "$CUR" ]; then
    CUR="${SECTIONS[$idx]}"; CUR_W=$w
  elif [ "$WRAP" = "off" ] || [ $((CUR_W + SEP_WIDTH + w)) -le "$BUDGET" ] \
       || { [ "$MAX_LINES" -gt 0 ] 2>/dev/null && [ "${#PLAIN[@]}" -ge $((MAX_LINES - 1)) ]; }; then
    CUR="${CUR} ${SEP} ${SECTIONS[$idx]}"; CUR_W=$((CUR_W + SEP_WIDTH + w))
  else
    PLAIN+=("$CUR"); CUR="${SECTIONS[$idx]}"; CUR_W=$w
  fi
done
[ -n "$CUR" ] && PLAIN+=("$CUR")

LINES=("${PLAIN[@]}")

# ── Layout B: labelled gutter, one row per labelled section ──
# Only attempted when A already needed more than one row. On a wide terminal A is a
# single line and nothing beats that.
if [ "$WRAP" != "off" ] && [ "$LAYOUT" != "compact" ] && [ "${#PLAIN[@]}" -gt 1 ]; then
  GUTTER_W=0
  for label in "${SECTION_LABELS[@]}"; do
    [ -n "$label" ] && [ "${#label}" -gt "$GUTTER_W" ] && GUTTER_W=${#label}
  done
  [ "$GUTTER_W" -gt 0 ] && GUTTER_W=$((GUTTER_W + 2))

  if [ "$GUTTER_W" -gt 0 ]; then
    # Packed rows are NOT indented into the gutter, because they cannot be: Claude Code
    # strips leading whitespace from every line it renders. Measured — six leading
    # spaces and six leading U+00A0 both came back flush against an unindented line,
    # while a line starting with a letter kept its position. So the labelled rows align
    # with each other and the packed rows sit flush left above them, as a heading.
    #
    # The gutter is charged against the budget, or the labelled rows overflow by
    # exactly its width.
    INNER=$((BUDGET - GUTTER_W))
    [ "$INNER" -lt 16 ] && INNER=16

    GUT=()
    CUR=""
    CUR_W=0
    for idx in "${!SECTIONS[@]}"; do
      w=${SEC_W[$idx]}
      label="${SECTION_LABELS[$idx]}"
      if [ -n "$label" ]; then
        [ -n "$CUR" ] && { GUT+=("$CUR"); CUR=""; CUR_W=0; }
        GUT+=("$(printf "%s%-${GUTTER_W}s%s" "${C_GRAY}${D}" "$label" "${R}")${SECTIONS[$idx]}")
        continue
      fi
      if [ -z "$CUR" ]; then
        CUR="${SECTIONS[$idx]}"; CUR_W=$w
      elif [ $((CUR_W + SEP_WIDTH + w)) -le "$INNER" ]; then
        CUR="${CUR} ${SEP} ${SECTIONS[$idx]}"; CUR_W=$((CUR_W + SEP_WIDTH + w))
      else
        GUT+=("$CUR"); CUR="${SECTIONS[$idx]}"; CUR_W=$w
      fi
    done
    [ -n "$CUR" ] && GUT+=("$CUR")

    if [ "$LAYOUT" = "aligned" ] || [ "${#GUT[@]}" -le "${#PLAIN[@]}" ]; then
      LINES=("${GUT[@]}")
    fi
  fi
fi

for line in "${LINES[@]}"; do
  # %b, not the line as a format string. `printf "$line"` treated a branch name
  # containing `%` as a conversion spec, so a branch like `feat/100%-coverage`
  # rendered as garbage or swallowed the rest of the line. %b expands the \033
  # escapes and treats every `%` as a literal, which is also why the percentage
  # segments above now write a single `%` rather than escaping it as `%%`.
  printf '%b\n' "$line"
done
