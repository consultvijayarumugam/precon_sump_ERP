import assert from "node:assert/strict";
import { test } from "node:test";
import { agoText, barPct, clockOffset, leadName, pctText, timerText } from "./calls.ts";
import { presetRange } from "./date-range.ts";

const NOW = Date.parse("2026-12-12T10:00:00Z");

test("answered % reads as a dash with no calls", () => {
  assert.equal(pctText(63), "63%");
  assert.equal(pctText(0), "0%");
  assert.equal(pctText(null), "–");
});

test("a running call timer in minutes and seconds, hours when long, never negative", () => {
  assert.equal(timerText("2026-12-12T09:59:53Z", NOW), "0:07");
  assert.equal(timerText("2026-12-12T09:55:55Z", NOW), "4:05");
  assert.equal(timerText("2026-12-12T08:57:57Z", NOW), "1:02:03");
  assert.equal(timerText("2026-12-12T10:00:30Z", NOW), "0:00");
});

test("time since the last call", () => {
  assert.equal(agoText(null, NOW), "–");
  assert.equal(agoText("2026-12-12T09:59:40Z", NOW), "just now");
  assert.equal(agoText("2026-12-12T09:48:00Z", NOW), "12 min ago");
  assert.equal(agoText("2026-12-12T08:00:00Z", NOW), "2 h ago");
  assert.equal(agoText("2026-12-12T07:55:00Z", NOW), "2 h 5 min ago");
  assert.equal(agoText("2026-12-11T09:00:00Z", NOW), "1 day ago");
  assert.equal(agoText("2026-12-09T09:00:00Z", NOW), "3 days ago");
});

test("the server's clock wins for timers", () => {
  assert.equal(clockOffset("2026-12-12T10:00:05Z", NOW), 5000);
});

test("chart bars", () => {
  assert.equal(barPct(0, 10), 0);
  assert.equal(barPct(5, 10), 50);
  assert.equal(barPct(1, 1000), 2);
  assert.equal(barPct(3, 0), 0);
});

test("a lead by name, or its number", () => {
  assert.equal(leadName({ name: "Ravi", phone: "+91 98765" }), "Ravi");
  assert.equal(leadName({ name: null, phone: "+91 98765" }), "+91 98765");
  assert.equal(leadName(null, "+91 111"), "+91 111");
});

test("Last 7 days and Last 15 days end today (India days)", () => {
  const now = new Date(2026, 11, 12, 15, 0);
  assert.deepEqual(presetRange("last7", now), { preset: "last7", from: "2026-12-06", to: "2026-12-12" });
  assert.deepEqual(presetRange("last15", now), { preset: "last15", from: "2026-11-28", to: "2026-12-12" });
});
