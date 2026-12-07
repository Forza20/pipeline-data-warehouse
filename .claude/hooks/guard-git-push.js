// PreToolUse hook for Bash and PowerShell in this project (main session and every agent).
// settings.json allows `git *`, so `git -C <any repo> push` would otherwise run without asking.
// Rules:
// - a command that mentions push but is not a plain `git -C <path> push ...` -> blocked
// - a push chained with other commands (&&, ;, |, newline)                   -> blocked
// - a push to <project>/datasets (dataset-publisher)                          -> allowed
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
    input = JSON.parse(raw);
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
  if (norm(abs) === norm(path.join(projectDir, 'datasets'))) process.exit(0);
  ask('push to ' + target + ' is outside datasets/. Confirm this repo and branch.');
});
