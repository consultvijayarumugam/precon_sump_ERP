import assert from "node:assert/strict";
import { test } from "node:test";
import { daysLabel, isLate, salespersonChip, stageBreakdown, totals, type SalespersonSummary } from "./handovers.ts";
import { defaultColumns, exportBody, exportLabel } from "./lead-export.ts";

const suresh: SalespersonSummary = {
  id: "s1",
  fullName: "Suresh",
  total: 42,
  open: 30,
  won: 8,
  lost: 4,
  untouched: 5,
  byStage: [
    { stageId: "won", count: 8 },
    { stageId: "fu", count: 30 },
    { stageId: "lost", count: 4 },
  ],
};

test("handed over: chips, days, overdue", () => {
  assert.equal(salespersonChip(suresh), "Suresh 42");
  assert.equal(daysLabel(0), "Today");
  assert.equal(daysLabel(1), "1 day");
  assert.equal(daysLabel(12), "12 days");
  assert.equal(isLate("2026-11-01T10:00:00Z", Date.parse("2026-11-02T00:00:00Z")), true);
  assert.equal(isLate("2026-11-03T10:00:00Z", Date.parse("2026-11-02T00:00:00Z")), false);
  assert.equal(isLate(null), false);
});

test("handed over: a salesperson's statuses in pipeline order, and the totals", () => {
  const stages = [
    { id: "fu", name: "Follow Up" },
    { id: "won", name: "Won" },
    { id: "lost", name: "Lost" },
  ];
  assert.deepEqual(stageBreakdown(suresh, stages), [
    { name: "Follow Up", count: 30 },
    { name: "Won", count: 8 },
    { name: "Lost", count: 4 },
  ]);
  assert.deepEqual(totals([suresh, { ...suresh, id: "s2", total: 58, untouched: 1 }]), { total: 100, open: 60, won: 16, lost: 8, untouched: 6 });
});

test("export: ticked rows win over filters; empty filters are left out", () => {
  const filters = { stageId: "st1", search: "", source: "META", createdFrom: "2026-11-01" };
  assert.deepEqual(exportBody({ mode: "filters", filters, ids: ["a"], columns: ["name"], format: "csv" }), {
    format: "csv",
    columns: ["name"],
    stageId: "st1",
    source: "META",
    createdFrom: "2026-11-01",
  });
  assert.deepEqual(exportBody({ mode: "selected", filters, ids: ["a", "b"], columns: ["name", "phone"], format: "xlsx" }), {
    format: "xlsx",
    columns: ["name", "phone"],
    ids: ["a", "b"],
  });
  assert.equal(exportLabel(137), "Export 137 leads");
  assert.equal(exportLabel(1), "Export 1 lead");
  assert.deepEqual(defaultColumns([{ key: "name", label: "Name", default: true }, { key: "email", label: "Email", default: false }]), ["name"]);
});
