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
"not seen rendered" and leave out clipped text, label overlap and how the data looks in the charts. The
wireframe draws all text in its own greys: judge contrast only from the font and background colours in
`layout-config.json` and `visual.json`, never from the drawn text.

**Before any file is changed, Power BI Desktop must be closed** (`Check-Tools.ps1 -DesktopOnly`): an open report
overwrites the changes on its next save. If the user has it open, ask them to close it.

## 3. Translate to Power BI

Every finding becomes one change with one of these levers, or it is dropped:

| Lever | Where |
|---|---|
| Titles, labels, texts | `labels`, `texts` in `layout-config.json`. The key in `texts` is the template's **original** text (`template.json`, `pages[].texts`), not the text now on the page: edit the entry that is there. A key that matches nothing is ignored without a warning, so check the new text in a new `--preview`. |
| Contrast of a colour key | `colors` in `layout-config.json`, only to fix contrast; the user's palette stays (step 6) |
| A visual that adds nothing | its field set to `null` in `layout-config.json`. That is global: every visual on every page that needs the field goes. Use it only when a `--preview` with the change lists that one visual and no other new one under `dropped`; otherwise only list the finding. Never a KPI from the dashboard plan. |
| Position, size, alignment, spacing, tab order | `position` in the page's `visual.json`, no new overlaps. The limit is the page's own width and height in `page.json` (the tooltip page is small). A visual with `parentGroupName` has coordinates relative to its group; the wireframe shows absolute ones. |

The dashboard plan, the chosen pages, the measures and the numbers never change here.

## 4. Decide, apply, prove

Keep at most 4 findings per page, the most important first.
- **Normal run:** ask with AskUserQuestion before changing anything (principle 1): the recommended changes as
  one multiSelect per page, each with what is wrong, the change and its effect. A page with one finding gets a
  single-select: "Apply (Recommended)" or "Keep as it is".
- **Fast mode:** apply only the recommended `labels` and `texts` changes. Colours, removals and placement stay
  open. Ask about all of them at the hand-over (step 10).

Apply, in this order, now and again at the hand-over:
1. Run pbip-layout's `check-fields.js` and `validate-report.js` and note the errors that are already there.
2. Change `layout-config.json`, copy it to `pbip/docs/layout-config.json` (the catalog reads that one) and run
   `gen-report.js`.
3. Make the `visual.json` changes last, because `gen-report.js` rebuilds its pages and would undo them.
4. Run both checks again. Undo a change only when it brings a **new** error. Without the report CLI,
   `validate-report.js` cannot run: use the JSON check from step 0 instead and say so.

On "Keep my model" change only the pages pbip-layout built; findings on the user's own pages are only listed.

Write `runs/<run-id>/design-pass.md` (per page: evidence used, finding, change, applied / asked / declined) and
`extras.design_pass` in `choices.json`: `status` (`done` or `skipped`), `evidence` (`screenshots`, `wireframe`
or `files`), and `changes[]` (`page`, `visual`, `lever`, `from`, `to`, `state`). **Every later rebuild of the
report** in this run repeats all accepted `changes[]`: those in `layout-config.json` after any script that
rewrites it (`gen-measures.js --write-config`, `suggest-fields.js`) and before `gen-report.js`, those in
`visual.json` after it, then step 4.
