#!/usr/bin/env node
// The run's driver tree (runs/<run-id>/medallion/docs/driver-tree.json) as a DAX check: the drivers multiplied
// together must give the goal, in total and per member of `check_split`. Ported from the pipeline-power-bi
// skill (scripts/driver-checks.js) for the medallion pipeline, which has no
// build spec: the measures are read from the PBIP's TMDL.
//
//   node tools/driver-check.js runs/<run-id>
//
// Writes runs/<run-id>/medallion/tests/driver-check.dax (for DAX query view) and prints JSON:
// { ok, file, checks, warnings, tree } – `tree` is the tree as text lines for model-decisions.md and the scorecard.
//
// No check is written (a warning says why) when a driver is missing, has no measure, or is defined through the
// goal, its parent or a sibling driver: such factors cancel out, so the product would always equal the goal.
// The check proves the arithmetic, not that the drivers are the right ones for the business.
'use strict';
const fs = require('fs');
const path = require('path');

const low = (s) => String(s || '').toLowerCase();
const unquote = (s) => String(s).replace(/^'|'$/g, '').replace(/''/g, "'");
const kids = (n) => (Array.isArray(n.drivers) ? n.drivers : []);
const q = (n) => `'${String(n).replace(/'/g, "''")}'`;
const ref = (s) => { const m = String(s).match(/^'?(.+?)'?\[(.+)\]$/); return m ? { table: m[1].replace(/''/g, "'"), column: m[2] } : null; };
const cref = (r) => `${q(r.table)}[${r.column.replace(/]/g, ']]')}]`;
const mref = (n) => `[${String(n).replace(/]/g, ']]')}]`;

function readTree(t) {
  return t && t.goal && kids(t).length ? t : null;
}

// The measures a formula uses. Every `[x]` and `Table[x]` whose name is a measure counts.
function measureRefs(expr) {
  const text = String(expr || '').replace(/"(?:[^"]|"")*"/g, '""').replace(/\/\*[\s\S]*?\*\/|(?:\/\/|--).*$/gm, ' ');
  return [...text.matchAll(/(?:'(?:[^']|'')+'|[A-Za-z_]\w*)?\[([^\]]+)\]/g)].map((m) => low(m[1]));
}

// measures: [{ name, expr }] from the model
function driverChecks(tree, measures, warnings = []) {
  const exprs = new Map(measures.map((m) => [low(m.name), m.expr]));
  const inModel = (n) => !!n.measure && exprs.has(low(n.measure));
  const exprOf = (n) => (inModel(n) ? exprs.get(low(n.measure)) : null);
  const reaches = (n) => {
    const seen = new Set();
    (function walk(expr) {
      for (const r of measureRefs(expr)) if (exprs.has(r) && !seen.has(r)) { seen.add(r); walk(exprs.get(r)); }
    })(exprOf(n));
    return seen;
  };
  const out = [];
  if (tree.check_split && !ref(tree.check_split)) warnings.push(`driver tree: check_split "${tree.check_split}" is not Table[Column]`);

  // why the node cannot be checked, or null
  function obstacle(parent, drivers, ancestors, operator) {
    if (operator && operator !== 'multiply') return `its formula is "${operator}", only multiplied drivers are checked`;
    if (drivers.length < 2) return 'it needs at least two drivers';
    const missing = [parent, ...drivers].filter((n) => n.status === 'missing');
    if (missing.length) return `${missing.map((n) => n.name).join(', ')} missing`;
    const without = [parent, ...drivers].filter((n) => !exprOf(n));
    if (without.length) return `no measure in the model for ${without.map((n) => n.name).join(', ')}`;
    const others = (d) => [...ancestors, parent, ...drivers].filter((n) => n !== d && n.measure);
    for (const d of drivers) {
      const used = reaches(d);
      const read = others(d).find((n) => used.has(low(n.measure)));
      if (read) return `${d.name} reads [${read.measure}], so the factors cancel out; write it from its columns`;
      const same = others(d).find((n) => low(n.measure) === low(d.measure));
      if (same) return `${d.name} and ${same.name} are the same measure`;
    }
    const back = reaches(parent);
    const circular = drivers.find((d) => back.has(low(d.measure)));
    if (circular) return `it is itself built from [${circular.measure}], so the check would always pass`;
    return null;
  }

  (function node(parent, drivers, ancestors, operator) {
    const why = obstacle(parent, drivers, ancestors, operator);
    if (why) warnings.push(`driver tree: no check for ${parent.name} – ${why}`);
    else {
      const G = mref(parent.measure);
      const ds = drivers.map((d) => mref(d.measure));
      const label = `${parent.name} = ${drivers.map((d) => d.name).join(' × ')}`;
      // DOUBLE: a fixed decimal would round to 4 decimals between the factors
      const num = (x, zero) => `CONVERT ( ${x}${zero ? ' + 0' : ''}, DOUBLE )`;
      const diff = (zero) => `ROUND ( ABS ( ${num(G, zero)} - ${ds.map((x) => num(x, zero)).join(' * ')} ), 2 )`;
      out.push({ name: `${label} (total)`, dax: `IF ( ${[G, ...ds].map((x) => `ISBLANK ( ${x} )`).join(' || ')}, 1, ${diff(false)} )` });
      const r = tree.check_split && ref(tree.check_split);
      // a blank counts as 0 here: a member without data gives 0 = 0, a goal without its drivers does not
      if (r) out.push({ name: `${label} (per ${tree.check_split})`, dax: `SUMX ( ALL ( ${cref(r)} ), ${diff(true)} ) + 0` });
    }
    for (const d of drivers) if (kids(d).length) node(d, kids(d), [...ancestors, parent], d.operator);
  })(tree.goal, kids(tree), [], tree.operator);
  return out;
}

// the tree as text lines ; the first line is the goal, the rest are indented below it
function treeLines(tree) {
  const cols = (n) => ((n.columns || []).length ? n.columns.join(', ') : '–');
  const formula = (n) => n.formula || kids(n).map((d) => d.name).join(' × ');
  const lines = [`Driver tree: ${tree.goal.name} = ${formula(tree)} (measured by ${cols(tree.goal)})`];
  (function walk(parent, drivers, pad) {
    const missing = drivers.filter((d) => d.status === 'missing').map((d) => d.name);
    if (missing.length) lines.push(`${pad}- ${parent.name}: not checkable: ${missing.join(', ')} missing`);
    for (const d of drivers) {
      const what = d.status === 'missing' ? `missing – needs ${d.needs || 'data that is not in the files'}` : cols(d);
      lines.push(`${pad}- ${d.name}: ${what}${kids(d).length ? ` (= ${formula(d)})` : ''}`);
      if (kids(d).length) walk(d, kids(d), `${pad}  `);
    }
  })(tree.goal, kids(tree), '  ');
  return lines;
}

// measures of a TMDL model (name and formula)
function tmdlMeasures(defDir) {
  const out = [];
  const dir = path.join(defDir, 'tables');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.tmdl')) : []) {
    let cur = null;
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s+measure ('(?:[^']|'')+'|[^\s=]+)\s*=\s*(.*)$/);
      if (m) { cur = { name: unquote(m[1]), expr: m[2].replace(/^```\s*$/, '') }; out.push(cur); continue; }
      if (/^\t\t(\w+:|annotation\b|changedProperty\b)/.test(line) || /^\t(\/\/\/|\w)/.test(line)) cur = null;
      if (cur) cur.expr += `\n${line.replace(/^\s*```\s*$/, '')}`;
    }
  }
  return out;
}

module.exports = { readTree, driverChecks, treeLines, tmdlMeasures };

if (require.main === module) {
  const runDir = path.resolve(process.argv[2] || '');
  const treeFile = path.join(runDir, 'medallion', 'docs', 'driver-tree.json');
  if (!process.argv[2] || !fs.existsSync(treeFile)) {
    console.error('Usage: node tools/driver-check.js runs/<run-id>   (needs medallion/docs/driver-tree.json)');
    process.exit(2);
  }
  const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
  const tree = readTree(read(treeFile));
  const warnings = [];
  let checks = [];
  // the PBIP folder: run.json → paths.pbip (the .pbip file or its folder), else runs/<id>/pbip
  let pbip = path.join(runDir, 'pbip');
  const runJson = path.join(runDir, 'run.json');
  if (fs.existsSync(runJson)) {
    const p = ((read(runJson).paths || {}).pbip) || '';
    if (p) {
      const abs = path.isAbsolute(p) ? p : path.resolve(runDir, '..', '..', p);
      pbip = /\.pbip$/i.test(abs) ? path.dirname(abs) : abs;
    }
  }
  const sm = fs.existsSync(pbip) ? fs.readdirSync(pbip).find((x) => x.endsWith('.SemanticModel')) : null;
  if (!tree) warnings.push('driver-tree.json has no goal or no drivers');
  else if (!sm) warnings.push(`no .SemanticModel folder in ${pbip}`);
  else checks = driverChecks(tree, tmdlMeasures(path.join(pbip, sm, 'definition')), warnings);

  const out = path.join(runDir, 'medallion', 'tests', 'driver-check.dax');
  if (checks.length) {
    const s = (x) => `"${String(x).replace(/"/g, '""')}"`;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, ['// Driver tree check. Power BI Desktop → Refresh → DAX query view → paste this → Run. Every Difference should be 0.',
      'EVALUATE', '    SELECTCOLUMNS (', '        {', checks.map((c) => `            ( ${s(c.name)}, ${c.dax} )`).join(',\n'), '        },',
      '        "Check", [Value1],', '        "Difference", [Value2]', '    )', ''].join('\n'), 'utf8');
  } else if (fs.existsSync(out)) fs.unlinkSync(out); // no check now: do not leave an old one behind
  console.log(JSON.stringify({ ok: true, file: checks.length ? out : null, checks: checks.length, warnings,
    tree: tree ? treeLines(tree) : [] }, null, 1));
}
