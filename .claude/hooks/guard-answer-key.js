// PreToolUse hook for the builder agents (medallion-builder, layout-applier, catalog-builder):
// the answer key is off limits. Blocks Bash, PowerShell, Read, Glob and Grep calls that name
//   - an answers folder (datasets\answers\, answers/<run-id>, *_answers\)
//   - expected_findings.json / expected_values.json
//   - the messy-datasets repo or the messy-dataset skill (they hold the generator and the key)
// The deny rules Read(./datasets/answers/**) in .claude/settings.json cover the file tools for
// every caller; this hook adds the shell and the other names. The orchestrator is not limited:
// it fetches the key with git show for the scorecard.
// Exit 2 blocks and sends stderr back to the agent.
const KEY = /(^|[\s\\/'"=:(])answers([\s\\/'"):]|$)|_answers[\\/]|expected_(findings|values)|messy-datasets?\b/i;

let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let input = {};
  try {
    input = JSON.parse(raw).tool_input || {};
  } catch (e) {
    block('unreadable hook input');
  }
  const text = ['command', 'file_path', 'path', 'pattern', 'glob'].map(k => String(input[k] || '')).join('\n');
  const m = text.match(KEY);
  if (m) block('"' + m[0].trim() + '"');
  process.exit(0);
});

function block(why) {
  console.error('Blocked by .claude/hooks/guard-answer-key.js (' + why + '): the answer key, the messy-datasets repo ' +
    'and the messy-dataset skill are off limits for this agent. Use only datasets\\runs\\<run-id>\\.');
  process.exit(2);
}
