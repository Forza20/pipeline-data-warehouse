// PreToolUse hook for Bash and PowerShell in this project (main session and every agent).
// settings.json allows `git *`, so `git -C <any repo> push` would otherwise run without asking.
// Rules:
// - a command that mentions push but is not a plain `git -C <path> push ...` -> blocked
// - a push chained with other commands (&&, ;, |, newline)                   -> blocked
// - a remote other than origin, a refspec with ":" or "+", or an extra flag  -> blocked
// - a push to <project>/datasets: only `push [-u] origin main`                -> allowed
// - a push to any other repo (for example your vault)                         -> asks you first
// Force pushes are already denied in settings.json. Exit 2 blocks and sends stderr back.
// Unsure = blocked.
const path = require('path');

function norm(p) {
  let s = p.replace(/\\/g, '/');
  const m = s.match(/^\/([a-zA-Z])\/(.*)$/); // Git Bash form /c/Users/...
  if (m) s = m[1] + ':/' + m[2];
  s = path.posix.normalize(s).replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

function block(msg) {
  process.stderr.write('guard-git-push: ' + msg + '\n');
  process.exit(2);
}

function ask(msg) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: 'guard-git-push: ' + msg,
      },
    })
  );
  process.exit(0);
}

let raw = '';
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(raw.replace(/^﻿/, ''));
  } catch (e) {
    block('could not read hook input');
  }
  const cmd = String((input.tool_input && input.tool_input.command) || '');
  if (!/\bgit\b/.test(cmd) || !/\bpush\b/.test(cmd)) process.exit(0);

  if (/&&|\|\||;|\||\n/.test(cmd.trim())) {
    block('run a git push as its own tool call, not chained with other commands');
  }
  const m = cmd.trim().match(/^git\s+-C\s+("([^"]+)"|'([^']+)'|(\S+))\s+push(\s|$)/);
  if (!m) {
    block('push only with `git -C <repo> push origin main` (see messy-pipeline.md)');
  }
  const target = m[2] || m[3] || m[4];
  const cwd = input.cwd || process.cwd();
  const projectDir = process.env.CLAUDE_PROJECT_DIR || cwd;
  const abs = /^([a-zA-Z]:|\/|\\\\)/.test(target) ? target : path.resolve(cwd, target);

  // What follows `push`: flags, then exactly `origin <branch>` (or `origin --delete <branch>`).
  const OK_FLAGS = new Set(['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose']);
  const rest = cmd.trim().slice(m[0].length).trim().split(/\s+/).filter(Boolean);
  let del = false;
  const pos = [];
  for (const a of rest) {
    if (a === '--delete' || a === '-d') del = true;
    else if (OK_FLAGS.has(a)) continue;
    else if (a.startsWith('-')) block('flag ' + a + ' is not allowed in a pipeline push');
    else pos.push(a.replace(/^["']|["']$/g, ''));
  }
  if (pos[0] !== 'origin' || pos.length !== 2) {
    block('push exactly one branch to origin: `git -C <repo> push origin <branch>`');
  }
  const branch = pos[1];
  if (branch.includes(':') || branch.startsWith('+')) block('refspecs with ":" or "+" are not allowed');

  if (norm(abs) === norm(path.join(projectDir, 'datasets'))) {
    if (del || branch !== 'main') block('datasets/ takes only `push origin main`');
    process.exit(0);
  }
  if (del && branch === 'main') block('deleting main is not allowed');
  ask('push to ' + target + ' (' + (del ? 'delete ' : '') + branch + ') is outside datasets/. Confirm this repo and branch.');
});
