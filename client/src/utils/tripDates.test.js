import test from "node:test";
import assert from "node:assert/strict";

import {
  differenceInCalendarDays,
  getTripDateRange,
  parseDateKey,
  toDateKey,
} from "./tripDates.js";

test("date keys round-trip using local calendar dates", () => {
  const date = new Date(2028, 1, 29);
  assert.equal(toDateKey(date), "2028-02-29");
  assert.equal(toDateKey(parseDateKey("2028-02-29")), "2028-02-29");
});

test("date parsing rejects malformed and impossible calendar dates", () => {
  assert.equal(parseDateKey("2027-02-29"), null);
  assert.equal(parseDateKey("2027-13-01"), null);
  assert.equal(parseDateKey("not-a-date"), null);
});

test("trip date ranges include valid equal-day and multi-day trips", () => {
  assert.deepEqual(
    getTripDateRange({ start_date: "2027-06-12", end_date: "2027-06-12" }),
    {
      start: new Date(2027, 5, 12),
      end: new Date(2027, 5, 12),
    }
  );
  assert.ok(getTripDateRange({ start_date: "2027-06-12", end_date: "2027-06-15" }));
});

test("trip date ranges reject incomplete and reversed schedules", () => {
  assert.equal(getTripDateRange({ start_date: "2027-06-12" }), null);
  assert.equal(
    getTripDateRange({ start_date: "2027-06-15", end_date: "2027-06-12" }),
    null
  );
});

test("calendar day differences ignore time-zone and daylight-saving durations", () => {
  assert.equal(differenceInCalendarDays("2027-03-13", "2027-03-14"), 1);
  assert.equal(differenceInCalendarDays("2027-03-14", "2027-03-12"), -2);
  assert.equal(differenceInCalendarDays("invalid", "2027-03-12"), null);
});
