import { describe, expect, it } from "vitest";
import { parseDateRange, parseGuests, parseSubmittedAt } from "./free-text";

describe("parseDateRange", () => {
  const REF = "2026-06-04"; // submitted in June 2026

  it.each([
    ["18-20.8", "2026-08-18", "2026-08-20"],
    ["18.8-20.8", "2026-08-18", "2026-08-20"],
    ["18/8-20/8", "2026-08-18", "2026-08-20"],
    ["18/08 - 20/08", "2026-08-18", "2026-08-20"],
    ["18-20/8/2027", "2027-08-18", "2027-08-20"],
    ["18.8.26 - 20.8.26", "2026-08-18", "2026-08-20"],
    ["18.8.2026-20.8.2026", "2026-08-18", "2026-08-20"],
    ["18/8/2027 – 20/8/2027", "2027-08-18", "2027-08-20"], // en dash
    ["18 עד 20 באוגוסט", "2026-08-18", "2026-08-20"],
    ["18 באוגוסט עד 20 באוגוסט", "2026-08-18", "2026-08-20"],
    ["מ-18.8 עד 20.8", "2026-08-18", "2026-08-20"],
    ["בין 18 ל-20 באוגוסט", "2026-08-18", "2026-08-20"],
    ["18-20 אוגוסט 2027", "2027-08-18", "2027-08-20"],
    ["30.7-2.8", "2026-07-30", "2026-08-02"],
    ["August 18-20", "2026-08-18", "2026-08-20"],
    ["18 to 20 Aug", "2026-08-18", "2026-08-20"],
    ["18th - 20th august", "2026-08-18", "2026-08-20"],
    ["Aug 18 - Aug 20, 2027", "2027-08-18", "2027-08-20"],
    ["15/12/2026 - 17/12/2026", "2026-12-15", "2026-12-17"],
    ["15-12-2026 - 17-12-2026", "2026-12-15", "2026-12-17"],
    ["2026-12-15 - 2026-12-17", "2026-12-15", "2026-12-17"],
    ["  ‏18-20.8  ", "2026-08-18", "2026-08-20"], // RTL mark and spaces
  ])("%j -> %s..%s", (text, checkIn, checkOut) => {
    expect(parseDateRange(text, REF)).toEqual({ check_in: checkIn, check_out: checkOut });
  });

  describe("year inference", () => {
    it("uses the submission year when check-in is not before it", () => {
      expect(parseDateRange("4-6.6", "2026-06-04")).toEqual({ check_in: "2026-06-04", check_out: "2026-06-06" });
    });

    it("moves to the next year when the date already passed at submission", () => {
      expect(parseDateRange("2-4.1", "2026-12-09")).toEqual({ check_in: "2027-01-02", check_out: "2027-01-04" });
      expect(parseDateRange("3-5.6", "2026-06-04")).toEqual({ check_in: "2027-06-03", check_out: "2027-06-05" });
    });

    it("rolls check-out into the next year across New Year", () => {
      expect(parseDateRange("30.12-2.1", "2026-12-01")).toEqual({ check_in: "2026-12-30", check_out: "2027-01-02" });
      expect(parseDateRange("30.12-2.1.27", "2026-01-01")).toEqual({ check_in: "2026-12-30", check_out: "2027-01-02" });
      expect(parseDateRange("30.12.26-2.1", "2026-01-01")).toEqual({ check_in: "2026-12-30", check_out: "2027-01-02" });
    });

    it("keeps an explicit year even if it is in the past (validation decides)", () => {
      expect(parseDateRange("18-20.8.2025", "2026-06-04")).toEqual({ check_in: "2025-08-18", check_out: "2025-08-20" });
    });
  });

  it.each([
    [""],
    ["גמיש"],
    ["סוף אוגוסט"],
    ["18.8"], // no check-out
    ["18-20"], // no month
    ["20-18.8"], // check-out before check-in
    ["31.6-2.7"], // June 31 does not exist
    ["18.13-20.13"],
    ["18.8-20.8-22.8"],
    ["18 עד 20 בפלורנטין"], // not a month
  ])("returns null for %j", (text) => {
    expect(parseDateRange(text, REF)).toBeNull();
  });

  it("returns null for null and undefined", () => {
    expect(parseDateRange(null, REF)).toBeNull();
    expect(parseDateRange(undefined, REF)).toBeNull();
  });
});

describe("parseSubmittedAt", () => {
  it.each([
    ["2026-06-04T13:10:30.000Z", "2026-06-04"],
    ["2026-06-04T22:30:00.000Z", "2026-06-05"], // already the next day in Israel
    ["2026-06-04", "2026-06-04"],
    ["4/6/2026 13:10:30", "2026-06-04"],
    ["04.06.2026", "2026-06-04"],
  ])("%s -> %s", (text, expected) => {
    expect(parseSubmittedAt(text)).toBe(expected);
  });

  it.each([[""], [null], ["yesterday"], ["2026-13-01"], ["31/2/2026 10:00"]])("returns null for %j", (text) => {
    expect(parseSubmittedAt(text)).toBeNull();
  });
});

describe("parseGuests", () => {
  it.each([
    ["2 מבוגרים 4 ילדים", 2, 4, 0],
    ["2 מבוגרים, 4 ילדים ותינוק אחד", 2, 4, 1],
    ["2 מבוגרים 1 ילד 1 תינוק", 2, 1, 1],
    ["2 מבוגרים", 2, 0, 0],
    ["4 מבוגרים ו-2 תינוקות", 4, 0, 2],
    ["2 מבוגרים וילד", 2, 1, 0],
    ["מבוגרים: 2, ילדים: 3, תינוקות: 0", 2, 3, 0],
    ["מבוגרים 2 ילדים 1", 2, 1, 0],
    ["שני מבוגרים ושלושה ילדים", 2, 3, 0],
    ["זוג + 2 ילדים", 2, 2, 0],
    ["זוג", 2, 0, 0],
    ["2 adults, 2 children", 2, 2, 0],
    ["2 Adults 1 kid 1 baby", 2, 1, 1],
    ["two adults and one infant", 2, 0, 1],
    ["2+4+0", 2, 4, 0],
    ["2 + 3", 2, 3, 0],
    ["4", 4, 0, 0],
    [" 6 ", 6, 0, 0],
    ["5 אנשים", 5, 0, 0],
    ["2 מבוגרים 2 ילדים (בני 5 ו-8)", 2, 2, 0], // ages are not counts
  ])("%j -> %i/%i/%i", (text, adults, children, infants) => {
    expect(parseGuests(text)).toEqual({ adults, children, infants });
  });

  it.each([[""], [null], ["הרבה"], ["4 ילדים"], ["תלוי"]])("returns null for %j", (text) => {
    expect(parseGuests(text)).toBeNull();
  });
});
