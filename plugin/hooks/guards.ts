import type { On } from 'claude-code'

// pkillGuard denies a shell command (Bash, or a Monitor's) that runs `pkill -f` or `pgrep -f`, in
// every session and subagent.
//
// `-f PATTERN` matches whole command lines. The shell running the command has PATTERN in its own,
// and so does any other session's process that mentions it: `pkill -f` kills its own shell and
// processes it never started, and `pgrep -f` always finds at least its own shell, so a wait like
// `until ! pgrep -f job` never ends (it hung a lane on 2026-11-21). A command is denied when the
// word pkill or pgrep appears in it anywhere (bare, as a path, quoted, behind sudo -u, xargs, ssh,
// if, …) with a -f flag among the words after it, up to the next ; & | or newline: -f, a cluster
// holding f like -9f or -fl, or --full and its abbreviations. Only an argument of a command that
// searches or edits text (grep, rg, sed, git, gh) is let through, so `grep -rn "pkill -f"` and a
// commit message that mentions it run. Everything else fails closed: a heredoc body or an echo
// that only mentions it is denied too, and costs a retry. `pkill name` and `pgrep name` match
// process names, so both pass.

// group 1: which command; group 2: the words after it, up to the end of its command (a
// backslash-newline is joined first). Group 2 is a lookahead, so a pkill inside those words (in a
// `$(...)`) is still matched on its own.
const MATCHER = /(?<![\w.-])(pkill|pgrep)(?=[\s'"\\]|$)(?=([^;&|\n]*))/g
const FULL = /^(?:-[A-Za-z0-9]*f[A-Za-z0-9]*|--f(?:u(?:ll?)?)?)$/
// The command a position sits in: its first word, past reserved words, `command` and VAR=x.
const FIRST = /\s*(?:(?:then|do|else|elif|if|while|until|!|\{|command|\w+=[^\s;&|]*)\s+)*([^\s;&|'"()]*)/y
// Commands that search or edit the text they are given, never run it.
const MENTIONS = /^(?:\S*\/)?(?:grep|egrep|fgrep|rg|ag|ack|sed|git|gh)$/

const DENY = {
  pkill: "`pkill -f` matches its own shell and other sessions' processes; record `$!` or a pidfile at launch and kill that PID.",
  pgrep: "`pgrep -f` matches its own shell and other sessions' processes, so a wait on it never ends; record `$!` or a pidfile at launch and wait with `while kill -0 PID`.",
} as const

/** Which of pkill or pgrep `cmd` first runs with -f, or null. One pass over it, so a long command stays cheap. */
export function runsMatchFull(command: string): keyof typeof DENY | null {
  if (!command.includes('pkill') && !command.includes('pgrep')) return null // every Bash call comes through here
  const cmd = command.replace(/\\\n/g, ' ')
  // Quote state, the start of the current command and whether it only mentions text, carried
  // forward from one match to the next.
  let at = 0
  let quote = ''
  let start = 0
  let mentions: boolean | null = null
  for (const m of cmd.matchAll(MATCHER)) {
    for (; at < m.index; at++) {
      const c = cmd[at]
      if (quote === "'") quote = c === "'" ? '' : quote
      else if (c === '\\') at++
      else if (quote === '"') quote = c === '"' ? '' : quote
      else if (c === "'" || c === '"') quote = c
      else if (c === ';' || c === '&' || c === '|' || c === '\n' || c === '(') [start, mentions] = [at + 1, null]
    }
    if (mentions === null) {
      FIRST.lastIndex = start
      mentions = MENTIONS.test(FIRST.exec(cmd)?.[1] ?? '')
    }
    if (mentions) continue
    // A `)` that closes more than the words opened ends the command (`ps -p $(pgrep -x node) -f`:
    // the -f is ps's).
    let depth = 0
    for (const word of (m[2] ?? '').trim().split(/\s+/)) {
      const w = word.replace(/['"\\,()[\]{}]/g, '')
      if (w === '--') break
      if (FULL.test(w)) return m[1] as keyof typeof DENY
      depth += (word.match(/\(/g)?.length ?? 0) - (word.match(/\)/g)?.length ?? 0)
      if (depth < 0) break
    }
  }
  return null
}

export function pkillGuard(on: On) {
  on('tool.call', { tool: /^(Bash|Monitor)$/ }, ($, e, next) => {
    const command = e.tool === 'Bash' || e.tool === 'Monitor' ? e.command : undefined
    const hit = command ? runsMatchFull(command) : null
    return hit ? { deny: DENY[hit] } : next(e)
  })
}
