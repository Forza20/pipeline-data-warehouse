# Design pass with impeccable (step 8.6b)

Read right after pbip-layout has built the report, in every run (normal, `--fast`, "Keep my model", and a
`--resume` that changes the dashboard). Impeccable judges the layout; pbip-layout stays the only skill that
builds the pages.

## 1. Load it

Impeccable is a third-party skill and is not in this repository. Try in this order:
1. the Skill tool: `impeccable`, args `layout` (only when it is in the skill list);
2. by path, the first that exists: `.claude/skills/impeccable/SKILL.md`, `~/.claude/skills/impeccable/SKILL.md`.

Neither works: skip the pass, write `"design_pass": { "status": "skipped", "reason": "impeccable not installed" }`
in `choices.json` under `extras`, and say it in the hand-over. Never imitate it from memory.

Read its `reference/layout.md`, `reference/operate.md` and `reference/critique-rubric.md`. The mode is
always **Operate** (a dashboard). Impeccable is made for web pages, so these parts of it do not apply here:
- **Do not run its launcher** (`scripts/impeccable …`: `context`, `detect`, `shot`, `live`). It can download a
  program and ask about sharing usage (principle 3), and `detect` reads web code, not PBIR.
- No `init`, PRODUCT.md, DESIGN.md, new visual world, motion, responsive breakpoints or HTML/CSS edits.
- No sub-agents, scores or `.impeccable` snapshots: one pass, and say in `design-pass.md` that it was one pass.

## 2. What to look at

Use the best evidence there is, per page, and name it in the result:
1. **Screenshots** already taken in this run (`runs/<run-id>/screenshots/`), or new ones when Power BI Desktop
   is installed, closed or showing this report without unsaved changes, and free memory is at least 1.5 GB.
   One attempt. If Desktop hangs or the screenshot fails, do not retry and do not end its process: go to 2.
2. **The wireframe** (no Desktop needed):
   `node .claude\skills\pbip-layout\scripts\gen-report.js - runs\<run-id>\layout-config.json --preview runs\<run-id>\layout-preview.html`
   It shows real positions, sizes, colours, titles and fields. On "Keep my model" the config is
   `pbip/docs/layout-config.json`.
3. **The report files:** `position`, titles and formatting in each `visual.json`.

With 2 or 3 alone, judge only reading order, grouping, spacing, alignment, density, titles and contrast. Write
"not seen rendered" and leave out clipped text, label overlap and how the data looks in the charts.

## 3. Translate to Power BI

Every finding becomes one change with one of these levers, or it is dropped:

| Lever | Where |
|---|---|
| Titles, labels, texts | `labels`, `texts` in `layout-config.json` |
| Contrast of a colour key | `colors` in `layout-config.json`, only to fix contrast; the user's palette stays (step 6) |
| A visual that adds nothing | its field set to `null` in `layout-config.json`, never a KPI from the dashboard plan |
| Position, size, alignment, spacing, tab order | `position` in the page's `visual.json`, inside 1280 × 720, no new overlaps |

The dashboard plan, the chosen pages, the measures and the numbers never change here.

## 4. Decide, apply, prove

Keep at most 5 findings per page, the most important first.
- **Normal run:** ask with AskUserQuestion before changing anything (principle 1): the recommended changes as
  one multiSelect per page, each with what is wrong, the change and its effect.
- **Fast mode:** apply the recommended `layout-config.json` changes; do not apply `visual.json` changes or
  remove a visual. Ask about all of them at the hand-over (step 10).

Order: change `layout-config.json`, copy it to `pbip/docs/layout-config.json` (the catalog reads that one), run `gen-report.js`, then make the `visual.json` changes last, because
`gen-report.js` rebuilds its pages and would undo them. Then run pbip-layout's `check-fields.js` and
`validate-report.js`; both must say `ok: true`, otherwise undo the change that broke it. On "Keep my model"
change only the pages pbip-layout built; findings on the user's own pages are only listed.

Write `runs/<run-id>/design-pass.md` (per page: evidence used, finding, change, applied / asked / declined) and
`extras.design_pass` in `choices.json`: `status` (`done` or `skipped`), `evidence` (`screenshots`, `wireframe`
or `files`), and `changes[]` (`page`, `visual`, `lever`, `from`, `to`, `state`). **Every later run of
`gen-report.js`** in this run is followed by the accepted `visual.json` changes from `changes[]` again.
