import assert from "node:assert/strict";
import { test } from "node:test";
import { indiaNow, indiaToday, presetRange, DAY_REPORT_PRESETS, DEFAULT_PRESETS } from "./date-range.ts";
import { dayHead, heatLevel, idsParam, istTime, peopleLabel, talkCell, togglePerson } from "./day-reports.ts";

test("presets are India days, and Yesterday is offered on the day reports only", () => {
  const now = new Date(2026, 11, 3, 10, 30); // Thu 3 Dec 2026
  assert.deepEqual(presetRange("yesterday", now), { preset: "yesterday", from: "2026-12-02", to: "2026-12-02" });
  assert.deepEqual(presetRange("yesterday", new Date(2026, 11, 1, 9)), { preset: "yesterday", from: "2026-11-30", to: "2026-11-30" });
  assert.deepEqual(DAY_REPORT_PRESETS, ["today", "yesterday", "week", "month", "lastMonth"]);
  assert.equal(DEFAULT_PRESETS.includes("yesterday"), false);
  // 20:00 UTC on 2 Dec is already 3 Dec 01:30 in India.
  assert.equal(indiaToday(new Date("2026-12-02T20:00:00Z")), "2026-12-03");
  const n = indiaNow(new Date("2026-12-02T20:00:00Z"));
  assert.deepEqual([n.getDate(), n.getHours(), n.getMinutes()], [3, 1, 30]);
});

test("grid cells: zeros show as zero, shades scale with the busiest cell", () => {
  assert.equal(heatLevel(0, 10), 0);
  assert.equal(heatLevel(1, 10), 1);
  assert.equal(heatLevel(5, 10), 2);
  assert.equal(heatLevel(10, 10), 4);
  assert.equal(heatLevel(3, 0), 0);
  assert.equal(talkCell(0), "0m");
  assert.equal(talkCell(45), "45s");
  assert.equal(talkCell(750), "12m 30s");
  assert.equal(talkCell(11100), "3h 05m");
  assert.deepEqual(dayHead("2026-12-06"), { weekday: "Sun", date: "6 Dec", sunday: true });
  assert.match(istTime("2026-12-03T03:35:00Z"), /^9:05\s?am$/i);
  assert.equal(istTime(null), "–");
});

test("people filter", () => {
  const people = [{ id: "a", fullName: "Ravi" }, { id: "b", fullName: "Meena" }, { id: "c", fullName: "Kumar" }];
  assert.deepEqual(togglePerson(["a"], "b"), ["a", "b"]);
  assert.deepEqual(togglePerson(["a", "b"], "a"), ["b"]);
  assert.equal(peopleLabel([], people, "All salespeople"), "All salespeople");
  assert.equal(peopleLabel(["b"], people, "All"), "Meena");
  assert.equal(peopleLabel(["b", "c", "a"], people, "All"), "Meena + 2 more");
  assert.equal(idsParam([]), undefined);
  assert.equal(idsParam(["a", "b"]), "a,b");
});

test("talk-time grid metrics", async () => {
  const { talkMetric, talkTitle } = await import("./day-reports.ts");
  const s = { calls: 12, connected: 7, talkSeconds: 1325, avgConnectedSeconds: 189, firstCallAt: "2026-12-03T04:00:00Z", lastCallAt: "2026-12-03T12:30:00Z" };
  assert.deepEqual(talkMetric(s, "talk"), { text: "22m 05s", value: 1325 });
  assert.deepEqual(talkMetric(s, "calls"), { text: "12", value: 12 });
  assert.deepEqual(talkMetric(s, "connected"), { text: "7", value: 7 });
  assert.deepEqual(talkMetric(s, "avg"), { text: "3m 09s", value: 189 });
  assert.match(talkMetric(s, "first").text, /^9:30\s?am$/i);
  assert.match(talkMetric(s, "last").text, /^6:00\s?pm$/i);
  const zero = { calls: 0, connected: 0, talkSeconds: 0, avgConnectedSeconds: null, firstCallAt: null, lastCallAt: null };
  assert.deepEqual(talkMetric(zero, "talk"), { text: "0m", value: 0 });
  assert.deepEqual(talkMetric(zero, "avg"), { text: "–", value: 0 });
  assert.equal(talkMetric(zero, "first").text, "–");
  assert.match(talkTitle(zero, true), /not synced since this day began/);
  assert.equal(talkTitle(s, false).includes("12 calls, 7 connected"), true);
});
