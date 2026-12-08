import { describe, expect, it } from "vitest";
import { checkBookingRules, loadMaxGuests, type StayRequest } from "./booking-rules";
import { fakeSupabase } from "./test-utils/fake-supabase";

const STAY: StayRequest = { checkIn: "2026-12-10", checkOut: "2026-12-12", adults: 2, children: 2, infants: 1 };

describe("checkBookingRules: guests", () => {
  it("passes at exactly max_guests", () => {
    const r = checkBookingRules(STAY, { maxGuests: 4, minNights: null });
    expect(r).toEqual({ ok: true, nights: 2, countedGuests: 4, violations: [] });
  });

  it("does not count infants", () => {
    expect(checkBookingRules({ ...STAY, infants: 3 }, { maxGuests: 4, minNights: null }).ok).toBe(true);
  });

  it("fails above max_guests", () => {
    const r = checkBookingRules({ ...STAY, adults: 3 }, { maxGuests: 4, minNights: null });
    expect(r.ok).toBe(false);
    expect(r.violations).toEqual([{ code: "too_many_guests", guests: 5, maxGuests: 4 }]);
  });

  it("skips the check when max_guests is not configured", () => {
    expect(checkBookingRules({ ...STAY, adults: 30 }, { maxGuests: null, minNights: null }).ok).toBe(true);
    expect(checkBookingRules({ ...STAY, adults: 30 }, { maxGuests: 0, minNights: null }).ok).toBe(true);
  });
});

describe("checkBookingRules: minimum nights", () => {
  it("passes at exactly the minimum", () => {
    expect(checkBookingRules(STAY, { maxGuests: null, minNights: 2 }).ok).toBe(true);
  });

  it("fails below the minimum", () => {
    const r = checkBookingRules({ ...STAY, checkOut: "2026-12-11" }, { maxGuests: null, minNights: 2 });
    expect(r.violations).toEqual([{ code: "below_min_nights", nights: 1, minNights: 2 }]);
  });

  it("skips the check when no minimum is given", () => {
    expect(checkBookingRules({ ...STAY, checkOut: "2026-12-11" }, { maxGuests: null, minNights: null }).ok).toBe(true);
  });

  it("reports both violations together", () => {
    const r = checkBookingRules({ ...STAY, adults: 9, checkOut: "2026-12-11" }, { maxGuests: 4, minNights: 3 });
    expect(r.violations.map((v) => v.code)).toEqual(["too_many_guests", "below_min_nights"]);
  });

  it("rejects invalid dates", () => {
    expect(() => checkBookingRules({ ...STAY, checkOut: STAY.checkIn }, { maxGuests: 4, minNights: null })).toThrow();
  });
});

describe("loadMaxGuests", () => {
  it("reads properties.max_guests", async () => {
    const { db, queries } = fakeSupabase({ properties: { data: { max_guests: 8 }, error: null } });
    expect(await loadMaxGuests(db, "prop-1")).toEqual({ maxGuests: 8 });
    expect(queries[0].calls).toContainEqual(["select", "max_guests"]);
    expect(queries[0].calls).toContainEqual(["eq", "id", "prop-1"]);
  });

  it("treats a missing value as no limit", async () => {
    const { db } = fakeSupabase({ properties: { data: { max_guests: null }, error: null } });
    expect(await loadMaxGuests(db, "prop-1")).toEqual({ maxGuests: null });
  });

  it("returns null for an unknown property", async () => {
    const { db } = fakeSupabase({ properties: { data: null, error: null } });
    expect(await loadMaxGuests(db, "nope")).toBeNull();
  });
});
