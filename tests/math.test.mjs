import { test } from "node:test";
import assert from "node:assert/strict";
import * as u from "../lib/units.ts";
import * as geo from "../lib/geo.ts";
import * as tz from "../lib/tz.ts";

const near = (a, b, within) => assert.ok(Math.abs(a - b) <= within, `${a} should be within ${within} of ${b}`);

test("weights and distances survive a round trip between units", () => {
  for (const lb of [2.5, 45, 135, 187.5, 405]) assert.equal(u.fmtWeight(u.toKg(lb, "lb"), "lb"), String(lb));
  near(u.mTo(u.toM(26.2, "mi"), "mi"), 26.2, 1e-9);
  assert.equal(u.fmtDistance(5000, "km"), "5");
  assert.equal(u.fmtDistance(5000, "mi"), "3.11");
  assert.equal(u.fmtWeight(null, "kg"), "");
  near(u.lengthToM(32, "in"), 0.8128, 1e-9);
});

test("suggested weights land on numbers you can load", () => {
  assert.equal(u.fmtWeight(u.roundLoadable(u.toKg(137.3, "lb"), "lb"), "lb"), "137.5");
  assert.equal(u.roundLoadable(61.13, "kg"), 61.25);
});

test("times read and write the way people type them", () => {
  assert.equal(u.fmtDuration(3661), "1:01:01");
  assert.equal(u.fmtDuration(65), "1:05");
  assert.equal(u.fmtDuration(59.6), "1:00");
  assert.equal(u.fmtDuration(3900, { long: true }), "1h 5m");
  assert.deepEqual(["1:23:45", "23:45", "45", "1.5", "", "abc"].map(u.parseDuration), [5025, 1425, 2700, 90, null, null]);
  assert.equal(u.fmtPace(u.paceSecPer(5000, 1500, "km"), "km"), "5:00 /km");
  assert.equal(u.paceSecPer(0, 1500, "km"), null);
});

test("estimated one-rep max", () => {
  assert.equal(u.e1rm(100, 1), 100);
  near(u.e1rm(100, 10), 133.33, 0.01);
  assert.equal(u.e1rm(0, 10), 0);
});

// A straight run north. 0.0009 degrees of latitude is about 100 m.
function run(paces) {
  const out = [[45, -79, 0]];
  for (const s of paces) { const [lat, , t] = out[out.length - 1]; out.push([lat + 0.0009, -79, t + s * 1000]); }
  return out;
}

test("distance between two points", () => {
  near(geo.haversine([45, -79], [46, -79]), 111_195, 5);
  assert.equal(geo.haversine([45, -79], [45, -79]), 0);
});

test("the fastest kilometre is found in the middle of a run", () => {
  const best = geo.bestEfforts(run([...Array(20).fill(36), ...Array(12).fill(24), ...Array(20).fill(36)]));
  near(best.get("1K"), 240, 2);
  assert.ok(best.has("5K"));
  assert.equal(best.has("10K"), false);
  assert.equal(geo.bestEfforts([]).size, 0);
});

test("splits follow the pace of each kilometre", () => {
  const s = geo.splitsFromRoute(run([...Array(10).fill(30), ...Array(12).fill(40)]), 1000);
  assert.deepEqual(s.map(x => x.n), [1, 2]);
  near(s[0].seconds, 300, 2);
  near(s[1].seconds, 400, 2);
});

test("local days and clock changes", () => {
  assert.equal(tz.localDay("2026-07-02T03:30:00Z", "America/Toronto"), "2026-07-01");
  assert.equal(tz.zonedToUtc(2026, 1, 15, 18, 0, 0, "America/Toronto"), "2026-01-15T23:00:00.000Z");
  assert.equal(tz.zonedToUtc(2026, 7, 15, 18, 0, 0, "America/Toronto"), "2026-07-15T22:00:00.000Z");
  // The day the clocks go forward is 23 hours long.
  assert.equal((Date.parse(tz.dayStartUtc("2026-03-09", "America/Toronto")) - Date.parse(tz.dayStartUtc("2026-03-08", "America/Toronto"))) / 3600_000, 23);
  assert.equal(tz.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(tz.mondayOf("2026-12-27"), "2026-12-21");
  assert.equal(tz.safeTz("Not/AZone"), "UTC");
});
