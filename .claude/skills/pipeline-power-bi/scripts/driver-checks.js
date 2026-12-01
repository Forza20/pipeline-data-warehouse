#!/usr/bin/env node
// The driver tree of the dashboard plan (choices.json → analysis.dashboard_plan.driver_tree) as DAX checks with
// expected 0: the drivers multiplied together must give the goal, in total and per member of `check_split`.
// Used by build-docs.js (checks.dax) and run-summary.js (the tree as text).
//
//   node driver-checks.js runs/<run-id>     "Keep my model" runs (no build spec): writes driver-check.dax from
//                                           the measures in pbip/*.SemanticModel
//
// No check is written (a warning says why) when a driver is missing, has no measure, or is defined through the
// goal, its parent or a sibling driver: such factors cancel out, so the product would always equal the goal.
// The check proves the arithmetic, not that the drivers are the right ones for the business.
'use strict';
const fs = require('fs');
const path = require('path');
const { measuresTable, mref, cref, ref } = require('./filter-checks');

const low = (s) => String(s || '').toLowerCase();
const unquote = (s) => String(s).replace(/^'|'$/g, '').replace(/''/g, "'");
const kids = (n) => (Array.isArray(n.drivers) ? n.drivers : []);

function readTree(choices) {
  const p = choices && choices.analysis && choices.analysis.dashboard_plan;
  const t = p && p.driver_tree;
  return t && t.goal && kids(t).length ? t : null;
}

// The measures a formula uses. `Table[x]` is a column unless isMeasureTable says otherwise.
function measureRefs(expr, isMeasureTable) {
  const text = String(expr || '').replace(/"(?:[^"]|"")*"/g, '""').replace(/\/\*[\s\S]*?\*\/|(?:\/\/|--).*$/gm, ' ');
  return [...text.matchAll(/('(?:[^']|'')+'|[A-Za-z_]\w*)?\[([^\]]+)\]/g)]
    .filter((m) => !m[1] || isMeasureTable(unquote(m[1]))).map((m) => low(m[2]));
}

// model: { measures: [{ name, expr }], mref: (name) => DAX, isMeasureTable: (name) => bool,
//          inline: true = a node without a measure uses its own dax (only when that dax is on the model's columns) }
function driverChecks(tree, model, warnings = []) {
  const exprs = new Map(model.measures.map((m) => [low(m.name), m.expr]));
  const inModel = (n) => !!n.measure && exprs.has(low(n.measure));
  const exprOf = (n) => (inModel(n) ? exprs.get(low(n.measure)) : model.inline ? n.dax : null);
  const term = (n) => (inModel(n) ? model.mref(n.measure) : `CALCULATE ( ${n.dax} )`);
  const reaches = (n) => {
    const seen = new Set();
    (function walk(expr) {
      for (const r of measureRefs(expr, model.isMeasureTable)) if (!seen.has(r)) { seen.add(r); if (exprs.has(r)) walk(exprs.get(r)); }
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
      const same = d.measure && others(d).find((n) => low(n.measure) === low(d.measure));
      if (same) return `${d.name} and ${same.name} are the same measure`;
    }
    const back = reaches(parent);
    const circular = drivers.find((d) => d.measure && back.has(low(d.measure)));
    if (circular) return `it is itself built from [${circular.measure}], so the check would always pass`;
    return null;
  }

  (function node(parent, drivers, ancestors, operator) {
    const why = obstacle(parent, drivers, ancestors, operator);
    if (why) warnings.push(`driver tree: no check for ${parent.name} – ${why}`);
    else {
      const G = term(parent);
      const ds = drivers.map(term);
      const label = `${parent.name} = ${drivers.map((d) => d.name).join(' × ')}`;
      // DOUBLE: a fixed decimal would round to 4 decimals between the factors
      const num = (x, zero) => `CONVERT ( ${x}${zero ? ' + 0' : ''}, DOUBLE )`;
      const diff = (zero) => `ROUND ( ABS ( ${num(G, zero)} - ${ds.map((x) => num(x, zero)).join(' * ')} ), 2 )`;
      out.push({ name: `${label} (total)`, dax: `IF ( ${[G, ...ds].map((x) => `ISBLANK ( ${x} )`).join(' || ')}, 1, ${diff(false)} )`,
        expected: 0, assumes: 'driver tree: the drivers multiply to the goal (1 when the goal or a driver is blank)' });
      const r = tree.check_split && ref(tree.check_split);
      // a blank counts as 0 here: a member without data gives 0 = 0, a goal without its drivers does not
      if (r) {
        out.push({ name: `${label} (per ${tree.check_split})`, dax: `SUMX ( ALL ( ${cref(r)} ), ${diff(true)} ) + 0`,
          expected: 0, assumes: `driver tree: the drivers multiply to the goal for every ${tree.check_split}` });
      }
    }
    for (const d of drivers) if (kids(d).length) node(d, kids(d), [...ancestors, parent], d.operator);
  })(tree.goal, kids(tree), [], tree.operator);
  return out;
}

// for a run with a build spec
function specChecks(choices, B, warnings) {
  const tree = readTree(choices);
  if (!tree) return [];
  const mt = low(measuresTable(B));
  return driverChecks(tree, { measures: B.measures || [], mref: (n) => mref(B, n), isMeasureTable: (n) => low(n) === mt, inline: false }, warnings);
}

// the tree as text lines (run-summary.js); the first line is the goal, the rest are indented below it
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

module.exports = { readTree, driverChecks, specChecks, treeLines, tmdlMeasures };

if (require.main === module) {
  const runDir = path.resolve(process.argv[2] || '');
  const file = path.join(runDir, 'choices.json');
  if (!process.argv[2] || !fs.existsSync(file)) { console.error('Usage: node driver-checks.js runs/<run-id>   (needs choices.json)'); process.exit(2); }
  const tree = readTree(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));
  const pbip = path.join(runDir, 'pbip');
  const sm = fs.existsSync(pbip) ? fs.readdirSync(pbip).find((x) => x.endsWith('.SemanticModel')) : null;
  const warnings = [];
  let checks = [];
  if (!tree) warnings.push('no driver tree in analysis.dashboard_plan');
  else if (!sm) warnings.push(`no .SemanticModel folder in ${pbip}`);
  else {
    checks = driverChecks(tree, { measures: tmdlMeasures(path.join(pbip, sm, 'definition')), inline: true,
      mref: (n) => `[${String(n).replace(/]/g, ']]')}]`, isMeasureTable: () => true }, warnings);
  }
  const out = path.join(runDir, 'driver-check.dax');
  if (checks.length) {
    const s = (x) => `"${String(x).replace(/"/g, '""')}"`;
    fs.writeFileSync(out, ['// Driver tree check. Power BI Desktop → Refresh → DAX query view → paste this → Run. Every Difference should be 0.',
      'EVALUATE', '    SELECTCOLUMNS (', '        {', checks.map((c) => `            ( ${s(c.name)}, ${c.dax} )`).join(',\n'), '        },',
      '        "Check", [Value1],', '        "Difference", [Value2]', '    )', ''].join('\n'), 'utf8');
  }
  console.log(JSON.stringify({ ok: true, file: checks.length ? out : null, checks: checks.length, warnings }, null, 1));
}
