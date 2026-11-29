import { expect, test } from 'claude-code/testing'

// pkillGuard: a shell command where pkill or pgrep runs with -f is denied wherever it sits in it;
// one that matches by name, or hands a mention of pkill -f to grep, sed or git, runs.

const PKILL = "`pkill -f` matches its own shell and other sessions' processes; record `$!` or a pidfile at launch and kill that PID."
const PGREP = "`pgrep -f` matches its own shell and other sessions' processes, so a wait on it never ends; record `$!` or a pidfile at launch and wait with `while kill -0 PID`."
const bash = (command: string) => ({ tool: 'Bash', command }) as never

test('pkill -f and pgrep -f are denied wherever they run, and nothing else is', async ($, on) => {
  on('tool.call', (_$, e) => ({ result: {} as never, text: (e as unknown as { command: string }).command }))
  for (const c of [
    'pkill -f "python serve.py"',
    'pkill -9f alarm',
    'pkill --full alarm',
    'pkill --ful alarm',
    'pkill alarm -f',
    'cd /srv && pkill -f worker',
    'make; sudo -u svc pkill -fe worker',
    "ssh host 'pkill -f worker'",
    'ssh -o "BatchMode=yes" -p 2222 host pkill -f worker',
    'ssh host "tmux kill-session -t a; /usr/bin/pkill -f worker"',
    'timeout -s KILL 5 pkill -f worker',
    'echo "$(pkill -f worker)"',
    "bash -c 'pkill -f worker'",
    'while true; do pkill -f worker; sleep 1; done',
    '! pkill -f worker',
    'pkill -u "$(id -u)" -f worker',
    'pkill \\\n  -f worker',
    `python3 -c 'import subprocess; subprocess.run(["pkill", "-f", "worker"])'`,
    'echo pkill -f worker | sh',
    'pgrep worker | xargs -I{} pkill -f {}',
    'command pkill -f worker',
    'grep -c pgrep $(pkill -f worker)',
    'pgrep -l -- x $(pkill -f worker)',
  ]) {
    expect((await $.tool.call(bash(c))).deny).toBe(PKILL)
  }
  for (const c of [
    'pgrep -f worker',
    "ssh host 'pgrep -fl worker'",
    'until ! pgrep -q -f "pytest tests/x.py"; do sleep 5; done',
    'kill $(pgrep -f worker)',
    '/usr/bin/pgrep --full worker',
    'pgrep -f a | xargs -I{} pkill -f {}',
    'if pgrep -f worker; then pkill -f worker; fi',
  ]) {
    expect((await $.tool.call(bash(c))).deny).toBe(PGREP)
  }
  expect((await $.tool.call({ tool: 'Monitor', command: 'pkill -f worker', description: 'd', timeout_ms: 1000 } as never)).deny).toBe(PKILL)
  expect((await $.tool.call({ tool: 'Monitor', command: 'while pgrep -f worker; do sleep 1; done', description: 'd', timeout_ms: 1000 } as never)).deny).toBe(PGREP)
  for (const c of [
    'pgrep worker',
    'pgrep -l worker',
    'pgrep -F /run/worker.pid',
    'pkill worker',
    'pkill -9 worker',
    'pkill -F /run/worker.pid',
    'pkill -- -f',
    'pkill worker; tail -f log',
    'tail -f log | grep pkill',
    'grep -rn "pkill -f" bin',
    'grep -rn "pgrep -f" bin',
    "command grep -rn 'pgrep -f' ~/.agents",
    'ps -p $(pgrep -x node) -f',
    'docker logs $(pgrep -x x) -f',
    'sample $(pgrep -x Finder) 3 -file out.txt',
    "sed -i 's/pkill -f worker/kill $(cat w.pid)/' run.sh",
    'git commit -m "docs: never ssh in and pkill -f there"',
    `git commit -m "$(cat <<'EOF'\nguards: deny\n\npkill -f matches whole command lines.\nEOF\n)"`,
  ]) {
    expect((await $.tool.call(bash(c))).text).toBe(c)
  }
})
