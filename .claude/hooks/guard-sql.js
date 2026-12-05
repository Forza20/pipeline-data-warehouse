// PreToolUse hook for every execute_sql / apply_migration call in this project (main session and
// every agent). Writes may only touch the current run's schemas (schema_prefix in run.json).
// Comments and string/dollar-quoted literals are stripped first, so a function body is not checked
// (it only runs when called, and the call is checked).
//
// - public.mp_drop_schema(...)                    -> blocked: the user runs retention in the SQL Editor
// - a write to a schema that does not start mp_   -> blocked (bronze/silver/gold, retail_*, public ...)
// - a write to another run's mp_ schema           -> blocked
// - a write with an unqualified name              -> blocked (it would land in public)
// - no current run found                          -> mp_ writes ask the user instead
// Read-only statements pass untouched. Exit 2 blocks and sends stderr back. Unsure = blocked.
const fs = require('fs');
const path = require('path');
// runs/.current-run (written for run-reviewer) when the helper exists; else the "running" run.json.
let currentRun = () => null;
try {
  currentRun = require('./current-run.js');
} catch (e) {}

const IDENT = '(?:"(?:[^"]|"")+"|[a-z_][\\w$]*)';
const QNAME = IDENT + '(?:\\s*\\.\\s*' + IDENT + '){0,2}';
const QLIST = QNAME + '(?:\\s*,\\s*' + QNAME + ')*';
const OBJ = '(table|view|materialized\\s+view|function|procedure|schema|index|type|sequence|trigger|policy|rule|domain|aggregate)';
const TEMP = '(?:(?:unlogged|temp|temporary)\\s+)?';

// [regex, verb]; the last capture group is the name list, group 1 the object kind when there is one.
const TARGETS = [
  ['\\bdrop\\s+' + OBJ + '\\s+(?:concurrently\\s+)?(?:if\\s+exists\\s+)?(' + QLIST + ')', 'drop'],
  ['\\btruncate\\s+(?:table\\s+)?(?:only\\s+)?(' + QLIST + ')', 'truncate'],
  ['\\bdelete\\s+from\\s+(?:only\\s+)?(' + QNAME + ')', 'delete'],
  ['(?<!\\bdo )(?<!\\bfor )(?<!, )\\bupdate\\s+(?:only\\s+)?(' + QNAME + ')', 'update'],
  ['\\balter\\s+' + OBJ + '\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(' + QNAME + ')', 'alter'],
  ['\\binsert\\s+into\\s+(' + QNAME + ')', 'insert'],
  ['\\bmerge\\s+into\\s+(' + QNAME + ')', 'merge'],
  ['\\bcreate\\s+(?:or\\s+replace\\s+)?' + TEMP + OBJ + '\\s+(?:if\\s+not\\s+exists\\s+)?(' + QNAME + ')', 'create'],
  ['\\b(?:create|drop|alter)\\s+(?:unique\\s+)?(?:index|trigger|policy|rule)\\b[^;]*?\\bon\\s+(?:only\\s+)?(?:table\\s+)?(' + QNAME + ')', 'on'],
  ['\\b(?:in|on)\\s+schema\\s+(' + IDENT + '(?:\\s*,\\s*' + IDENT + ')*)', 'schema'],
  ['\\bcall\\s+(' + QNAME + ')', 'call'],
  ['\\bcomment\\s+on\\s+(?:column|table|view|function|procedure|schema)\\s+(' + QNAME + ')', 'comment'],
];
const NOT_A_NAME = new Set(['set', 'on', 'of', 'nowait', 'skip', 'cascade', 'restrict', 'restart', 'continue']);

let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let q = '';
  try {
    q = String((JSON.parse(raw).tool_input || {}).query || '');
  } catch (e) {
    block('unreadable hook input');
  }
  if (!q.trim()) process.exit(0);
  const s = strip(q);
  if (s === null) block('unterminated string, comment or quote');
  const low = s.toLowerCase().replace(/\s+/g, ' ');
  if (/\bmp_drop_schema\s*\(/.test(low)) {
    block('mp_drop_schema is run by the user in the SQL Editor (retention, messy-pipeline.md 2c)');
  }

  const targets = findTargets(low);
  if (!targets.length) process.exit(0);

  const run = currentRun() || runningRun();
  const unknown = [];
  for (const t of targets) {
    if (!t.schema) block(t.verb + ' "' + t.name + '" is not schema-qualified: write <run>_bronze|silver|gold.<name>');
    if (!t.schema.startsWith('mp_')) block(t.verb + ' on schema "' + t.schema + '": this project writes only to the run\'s mp_ schemas');
    if (run && !t.schema.startsWith(run.prefix)) {
      block(t.verb + ' on schema "' + t.schema + '": it belongs to another run (this run is ' + run.prefix + '*)');
    }
    if (!run) unknown.push(t.verb + ' ' + t.schema);
  }
  if (unknown.length) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: 'No running pipeline run found (runs/.current-run or a run.json step "running"). ' +
        'Writes to: ' + [...new Set(unknown)].join(', ').slice(0, 300) + ' (project hook guard-sql.js).',
    } }));
  }
  process.exit(0);
});

function findTargets(low) {
  const out = [];
  for (const stmt of low.split(';')) {
    for (const [src, verb] of TARGETS) {
      const re = new RegExp(src, 'gi');
      let m;
      while ((m = re.exec(stmt))) {
        const kind = m.length > 2 ? (m[1] || '') : '';
        if (/^(temp|temporary)\b/.test(stmt.slice(m.index).replace(/^create\s+(or\s+replace\s+)?/, ''))) continue;
        const names = m[m.length - 1];
        for (const q of names.split(/\s*,\s*/)) {
          const parts = (q.match(new RegExp(IDENT, 'gi')) || []).map(p => p.replace(/^"|"$/g, '').replace(/""/g, '"').toLowerCase());
          if (!parts.length || NOT_A_NAME.has(parts[0])) continue;
          let schema = '';
          if (verb === 'schema' || kind.startsWith('schema')) schema = parts[0];
          else if ((kind === 'index' && verb === 'create') || /^(trigger|policy|rule)$/.test(kind)) continue; // a bare name; its table is checked by 'on'
          else if (verb === 'comment' && parts.length === 2 && /\bcolumn\b/.test(stmt.slice(m.index, m.index + 20))) schema = '';
          else if (parts.length > 1) schema = parts[0];
          out.push({ verb, name: parts.join('.'), schema });
        }
      }
    }
  }
  return out;
}

// The run whose run.json has a step with status "running" (e.g. medallion-builder sets
// steps.medallion.status = running first). Exactly one such run, or null.
function runningRun() {
  try {
    const runs = path.resolve(__dirname, '..', '..', 'runs');
    const found = [];
    for (const d of fs.readdirSync(runs, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      let run;
      try {
        run = JSON.parse(fs.readFileSync(path.join(runs, d.name, 'run.json'), 'utf8'));
      } catch (e) {
        continue;
      }
      const prefix = String(run.schema_prefix || '').toLowerCase();
      if (!/^mp_[a-z0-9]+_s\d+_$/.test(prefix)) continue;
      const steps = run.steps || {};
      if (Object.values(steps).some(st => st && st.status === 'running')) found.push({ id: d.name, prefix });
    }
    return found.length === 1 ? found[0] : null;
  } catch (e) {
    return null;
  }
}

// Replace comments with a space and string/dollar-quoted literals with '' ; keep "identifiers" as they are.
function strip(t) {
  let out = '';
  let i = 0;
  const n = t.length;
  while (i < n) {
    const c = t[i];
    const c2 = t.substr(i, 2);
    if (c2 === '--') {
      while (i < n && t[i] !== '\n') i++;
      out += ' ';
    } else if (c2 === '/*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (t.substr(i, 2) === '/*') { depth++; i += 2; }
        else if (t.substr(i, 2) === '*/') { depth--; i += 2; }
        else i++;
      }
      if (depth > 0) return null;
      out += ' ';
    } else if (c === "'") {
      i++;
      let closed = false;
      while (i < n) {
        if (t[i] === "'" && t[i + 1] === "'") i += 2;
        else if (t[i] === "'") { i++; closed = true; break; }
        else i++;
      }
      if (!closed) return null;
      out += "''";
    } else if (c === '"') {
      let j = i + 1;
      while (j < n && !(t[j] === '"' && t[j + 1] !== '"')) j += t[j] === '"' ? 2 : 1;
      if (j >= n) return null;
      out += t.slice(i, j + 1);
      i = j + 1;
    } else if (c === '$') {
      const m = t.slice(i).match(/^\$([A-Za-z_]\w*)?\$/);
      if (m) {
        const end = t.indexOf(m[0], i + m[0].length);
        if (end < 0) return null;
        out += "''";
        i = end + m[0].length;
      } else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function block(why) {
  console.error('Blocked by .claude/hooks/guard-sql.js: ' + why + '. Writes in this project may only touch ' +
    'the current run\'s schemas (schema_prefix in run.json).');
  process.exit(2);
}
