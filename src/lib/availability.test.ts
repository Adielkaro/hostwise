import { describe, expect, it } from "vitest";
import { checkAvailability, findBlockedNights, isBlockingStatus } from "./availability";
import { fakeSupabase } from "./test-utils/fake-supabase";

describe("isBlockingStatus", () => {
  it("treats everything except available (or no row) as blocking", () => {
    expect(isBlockingStatus("booked")).toBe(true);
    expect(isBlockingStatus("pending")).toBe(true);
    expect(isBlockingStatus("maintenance")).toBe(true);
    expect(isBlockingStatus("something_new")).toBe(true);
    expect(isBlockingStatus("available")).toBe(false);
    expect(isBlockingStatus(null)).toBe(false);
    expect(isBlockingStatus(undefined)).toBe(false);
  });
});

describe("findBlockedNights", () => {
  it("is available when the calendar is empty", () => {
    const a = findBlockedNights("2026-12-10", "2026-12-13", []);
    expect(a.available).toBe(true);
    expect(a.nights).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(a.blockedNights).toEqual([]);
  });

  it("reports a booked night", () => {
    const a = findBlockedNights("2026-12-10", "2026-12-13", [
      { date: "2026-12-11", status: "booked" },
      { date: "2026-12-12", status: "available" },
    ]);
    expect(a.available).toBe(false);
    expect(a.blockedNights).toEqual([{ date: "2026-12-11", status: "booked" }]);
  });

  it("reports pending and maintenance nights too", () => {
    const a = findBlockedNights("2026-12-10", "2026-12-13", [
      { date: "2026-12-10", status: "pending" },
      { date: "2026-12-12", status: "maintenance" },
    ]);
    expect(a.blockedNights.map((n) => n.date)).toEqual(["2026-12-10", "2026-12-12"]);
  });

  it("does not count the check-out day as a night", () => {
    const a = findBlockedNights("2026-12-10", "2026-12-12", [{ date: "2026-12-12", status: "booked" }]);
    expect(a.available).toBe(true);
  });

  it("ignores rows outside the stay", () => {
    const a = findBlockedNights("2026-12-10", "2026-12-12", [{ date: "2026-12-09", status: "booked" }]);
    expect(a.available).toBe(true);
  });

  it("rejects invalid ranges", () => {
    expect(() => findBlockedNights("2026-12-12", "2026-12-10", [])).toThrow();
  });
});

describe("checkAvailability", () => {
  it("queries the stay's nights for the property and reports blocked nights", async () => {
    const { db, queries } = fakeSupabase({
      property_calendar: { data: [{ date: "2026-12-11", status: "booked" }], error: null },
    });
    const a = await checkAvailability("p1", "2026-12-10", "2026-12-13", db);
    expect(a.available).toBe(false);
    expect(a.blockedNights).toEqual([{ date: "2026-12-11", status: "booked" }]);

    const q = queries[0];
    expect(q.table).toBe("property_calendar");
    expect(q.calls).toContainEqual(["eq", "property_id", "p1"]);
    expect(q.calls).toContainEqual(["gte", "date", "2026-12-10"]);
    expect(q.calls).toContainEqual(["lt", "date", "2026-12-13"]);
  });

  it("throws on a database error", async () => {
    const { db } = fakeSupabase({ property_calendar: { data: null, error: { message: "down" } } });
    await expect(checkAvailability("p1", "2026-12-10", "2026-12-13", db)).rejects.toThrow(/down/);
  });
});
