---
name: reconcile
description: Use when two numbers that should agree do not, a report against its source, a rollup against its detail, two systems for the same table, to find where they diverge and why.
argument-hint: "[the two numbers or queries]"
---

# Reconcile

The job: two numbers that should match, the places where they stop matching, and the reasons. It reads, it changes no number.

Input: the two sides, the report, query or table of each, and the number each one gives. The tolerance, if one is agreed; otherwise it is 0.

## Steps

1. Name the two sides: the query, the table and the filter of each, and the number each one gives. Write down the tolerance now, before any difference is explained.
2. Make both sides comparable: the same grain, the same period, the same filters, the same currency and unit, the same time zone.
3. Compare the totals, then split by the dimensions until a difference sits in one slice: a day, a source, a status, a key.
4. In that slice, compare row by row: the rows only on one side, and the rows on both sides with different values.
5. Name the cause: a filter, a join that drops or doubles rows, a late delivery, a type conversion, a rounding, a time zone.
6. After each cause, show what is left of the difference, and go on until it is zero or inside the agreed tolerance.
7. Say which side is right, with the proof from the source.
8. Give the result as one web page.
9. Run the final check below, and put its result on the page.

## Output

One HTML file: the two numbers on top, the difference, the drill-down from the total to the slices, the rows behind each cause, and what is left after each cause.

## Final check

Measure every line on the finished page and show it as passed or failed, with the numbers. Fix what fails and check again. What still fails is reported as failed, never left out.

1. The sum: the first difference = the sum of the causes + what is left, to 0.01 for amounts and 1 for counts.
2. What is left is 0 or inside the tolerance from step 1. Otherwise the result is "unexplained", and the page says so at the top.
3. Both sides, run again now, give the same numbers as in step 1. A number that moved is named, and the comparison starts again from step 1.
4. Every cause has its keys and its row count, and its rows add up to its amount. No row key stands under two causes.
5. The HTML file opens, has the five parts of the Output, and every number on it is found in a query result.

## Reads

- both sides, the data contracts, the pipeline SQL, the query logs

## Writes

- the web page only

## In a pipeline-power-bi run

pipeline-power-bi loads this skill in its step 9 when a check's Difference is not 0 and no fix id explains
it. The two sides are the expected value (`expected-values.md`, from the source rows in `rows/`) and the
model's value (`checks.result.json`). Split with `source-stats.js runs/<run-id> --raw --queries <file>` on
the source side and DAX queries on the model side. Write the page to `runs/<run-id>/reconcile-<check>.html`
and hand the cause back to pipeline-power-bi, which fixes the step and rebuilds. Alone, this skill needs
no other skill.

## Keep the numbers as they are

- Leave both sides unchanged and report the difference: changing a number to make it match hides a real fault.
- Call a difference rounding only with the rows that show it: the label alone can hide a missing filter or a doubled join.
