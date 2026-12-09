import { describe, expect, it } from "vitest";
import {
  generateShortId, legacyGuests, normalizeIsraeliPhone, saveLead, todayInIsrael, validateLead,
  type FormAnswers, type LeadInput, type PartialLeadInput,
} from "./leads";
import { fakeSupabase } from "./test-utils/fake-supabase";

const TODAY = "2026-12-08";

const VALID = {
  property_id: "prop-1",
  name: "  דנה כהן ",
  phone: "050-123-4567",
  check_in: "2026-12-10",
  check_out: "2026-12-12",
  adults: 2,
  children: 1,
  infants: 0,
  lang: "he",
};

function errorsFor(body: unknown): string[] {
  const r = validateLead(body, TODAY);
  return r.ok ? [] : r.errors;
}

describe("normalizeIsraeliPhone", () => {
  it.each([
    ["0501234567", "972501234567"],
    ["050-123-4567", "972501234567"],
    ["050 123 4567", "972501234567"],
    ["(050) 123-4567", "972501234567"],
    ["+972501234567", "972501234567"],
    ["+972-50-123-4567", "972501234567"],
    ["972501234567", "972501234567"],
    ["00972501234567", "972501234567"],
    ["+9720501234567", "972501234567"],
    [" 0541234567 ", "972541234567"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeIsraeliPhone(input)).toBe(expected);
  });

  it.each([
    "",
    "123",
    "050123456", // too short
    "05012345678", // too long
    "021234567", // landline
    "+14155550123", // foreign
    "05O1234567", // letter O
    "+972 50 123 456",
  ])("rejects %s", (input) => {
    expect(normalizeIsraeliPhone(input)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(normalizeIsraeliPhone(undefined)).toBeNull();
    expect(normalizeIsraeliPhone(null)).toBeNull();
    expect(normalizeIsraeliPhone({})).toBeNull();
  });
});

describe("todayInIsrael", () => {
  it("uses the Israel date, not UTC", () => {
    // 22:30 UTC on Dec 8 is already Dec 9 in Israel (UTC+2 in winter).
    expect(todayInIsrael(new Date("2026-12-08T22:30:00Z"))).toBe("2026-12-09");
    expect(todayInIsrael(new Date("2026-12-08T10:00:00Z"))).toBe("2026-12-08");
  });
});

describe("validateLead", () => {
  it("accepts and normalizes a valid lead", () => {
    const r = validateLead(VALID, TODAY);
    expect(r).toEqual({
      ok: true,
      lead: {
        property_id: "prop-1",
        name: "דנה כהן",
        phone: "972501234567",
        check_in: "2026-12-10",
        check_out: "2026-12-12",
        adults: 2,
        children: 1,
        infants: 0,
        lang: "he",
      },
    });
  });

  it("accepts numeric strings for guest counts (form answers)", () => {
    const r = validateLead({ ...VALID, adults: "3", children: " 2 ", infants: "1" }, TODAY);
    expect(r.ok && [r.lead.adults, r.lead.children, r.lead.infants]).toEqual([3, 2, 1]);
  });

  it("defaults children, infants and lang", () => {
    const { children, infants, lang, ...rest } = VALID;
    void children; void infants; void lang;
    const r = validateLead(rest, TODAY);
    expect(r.ok && [r.lead.children, r.lead.infants, r.lead.lang]).toEqual([0, 0, "he"]);
  });

  it("accepts check-in today", () => {
    expect(errorsFor({ ...VALID, check_in: TODAY })).toEqual([]);
  });

  it("accepts lang en and a missing name", () => {
    const r = validateLead({ ...VALID, lang: "en", name: undefined }, TODAY);
    expect(r.ok && [r.lead.lang, r.lead.name]).toEqual(["en", null]);
  });

  it("rejects non-object bodies", () => {
    expect(errorsFor(null)).toHaveLength(1);
    expect(errorsFor([])).toHaveLength(1);
    expect(errorsFor("lead")).toHaveLength(1);
  });

  it("requires property_id", () => {
    expect(errorsFor({ ...VALID, property_id: "  " })).toContain("property_id is required");
  });

  it("rejects a bad phone", () => {
    expect(errorsFor({ ...VALID, phone: "12345" })[0]).toMatch(/phone/);
  });

  it("rejects badly formatted or impossible dates", () => {
    expect(errorsFor({ ...VALID, check_in: "10/12/2026" })[0]).toMatch(/check_in/);
    expect(errorsFor({ ...VALID, check_out: "2026-02-30" })[0]).toMatch(/check_out/);
  });

  it("rejects check-out on or before check-in", () => {
    expect(errorsFor({ ...VALID, check_out: VALID.check_in })).toContain("check_out must be after check_in");
    expect(errorsFor({ ...VALID, check_out: "2026-12-09" })).toContain("check_out must be after check_in");
  });

  it("rejects check-in in the past", () => {
    expect(errorsFor({ ...VALID, check_in: "2026-12-07" })).toContain("check_in is in the past");
  });

  it("requires at least one adult", () => {
    expect(errorsFor({ ...VALID, adults: 0 })).toContain("adults must be at least 1");
    expect(errorsFor({ ...VALID, adults: undefined })[0]).toMatch(/adults/);
  });

  it("rejects fractional, negative or non-numeric guest counts", () => {
    expect(errorsFor({ ...VALID, adults: 1.5 })[0]).toMatch(/adults/);
    expect(errorsFor({ ...VALID, children: -1 })[0]).toMatch(/children/);
    expect(errorsFor({ ...VALID, infants: "two" })[0]).toMatch(/infants/);
    expect(errorsFor({ ...VALID, adults: 500 })[0]).toMatch(/adults/);
  });

  it("rejects an unknown lang", () => {
    expect(errorsFor({ ...VALID, lang: "fr" })[0]).toMatch(/lang/);
  });

  it("reports every problem at once", () => {
    expect(errorsFor({ phone: "x" }).length).toBeGreaterThan(3);
  });
});

describe("generateShortId", () => {
  it("matches the sync-sheets format: 6 uppercase base-36 chars", () => {
    expect(generateShortId(() => 0.123456789)).toBe((0.123456789).toString(36).substring(2, 8).toUpperCase());
    for (let i = 0; i < 200; i++) expect(generateShortId()).toMatch(/^[0-9A-Z]{0,6}$/);
  });

  it("can be shorter than 6 chars for short base-36 fractions (same as the old code)", () => {
    expect(generateShortId(() => 0.5)).toBe("I");
  });
});

describe("legacyGuests", () => {
  it("is adults + children as a string", () => {
    expect(legacyGuests({ adults: 2, children: 1 })).toBe("3");
    expect(legacyGuests({ adults: 1, children: 0 })).toBe("1");
  });
});

describe("saveLead", () => {
  const lead: LeadInput = {
    property_id: "prop-1", name: "דנה", phone: "972501234567",
    check_in: "2026-12-10", check_out: "2026-12-12", adults: 2, children: 0, infants: 0, lang: "he",
  };

  it("inserts a new lead with status new", async () => {
    const { db, queries } = fakeSupabase({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [
        { data: null, error: null }, // duplicate check
        { data: { id: "conv-1" }, error: null }, // insert
      ],
    });
    expect(await saveLead(db, lead, () => "ABC123")).toEqual({ status: "created", id: "conv-1" });

    const [, dupCheck, insert] = queries;
    expect(dupCheck.calls).toEqual(expect.arrayContaining([
      ["eq", "property_id", "prop-1"],
      ["eq", "phone", "972501234567"],
      ["eq", "check_in", "2026-12-10"],
      ["eq", "check_out", "2026-12-12"],
    ]));
    expect(insert.calls).toContainEqual([
      "insert",
      { ...lead, guests: "2", short_id: "ABC123", status: "new" },
    ]);
  });

  it("stores guests as adults + children (infants free) and a generated short_id by default", async () => {
    const { db, queries } = fakeSupabase({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [{ data: null, error: null }, { data: { id: "conv-2" }, error: null }],
    });
    await saveLead(db, { ...lead, adults: 2, children: 3, infants: 1 });

    const insert = queries[2].calls.find(([m]) => m === "insert");
    const row = insert?.[1] as Record<string, unknown>;
    expect(row.guests).toBe("5");
    expect(row.short_id).toMatch(/^[0-9A-Z]{1,6}$/);
  });

  it("does not generate a short_id for a duplicate", async () => {
    const { db } = fakeSupabase({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [{ data: { id: "conv-old" }, error: null }],
    });
    let calls = 0;
    await saveLead(db, lead, () => { calls++; return "X"; });
    expect(calls).toBe(0);
  });

  it("returns the existing lead instead of inserting a duplicate", async () => {
    const { db, queries } = fakeSupabase({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [{ data: { id: "conv-old" }, error: null }],
    });
    expect(await saveLead(db, lead)).toEqual({ status: "duplicate", id: "conv-old" });
    expect(queries.some((q) => q.calls.some(([m]) => m === "insert"))).toBe(false);
  });

  it("rejects an unknown property without touching conversations", async () => {
    const { db, queries } = fakeSupabase({ properties: { data: null, error: null } });
    expect(await saveLead(db, lead)).toEqual({ status: "unknown_property" });
    expect(queries.map((q) => q.table)).toEqual(["properties"]);
  });

  it("throws on database errors", async () => {
    const { db } = fakeSupabase({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [{ data: null, error: null }, { data: null, error: { message: "insert failed" } }],
    });
    await expect(saveLead(db, lead)).rejects.toThrow(/insert failed/);
  });

  describe("partial leads and form answers", () => {
    const partial: PartialLeadInput = { ...lead, check_in: null, check_out: null, adults: null, children: null, infants: null };
    const formAnswers: FormAnswers = {
      answers: [{ question: "יש חיות?", answer: "כלב קטן", column: "שאלה 1" }],
      raw_dates: "סוף אוגוסט",
      raw_guests: "הרבה",
    };

    it("saves a lead without dates or guests, with form_answers", async () => {
      const { db, queries } = fakeSupabase({
        properties: { data: { id: "prop-1" }, error: null },
        conversations: [{ data: null, error: null }, { data: { id: "conv-3" }, error: null }],
      });
      expect(await saveLead(db, partial, () => "P1", { formAnswers })).toEqual({ status: "created", id: "conv-3" });
      expect(queries[2].calls).toContainEqual([
        "insert",
        { ...partial, guests: "", short_id: "P1", status: "new", form_answers: formAnswers },
      ]);
    });

    it("dedupes a lead without dates on phone + raw dates text", async () => {
      const { db, queries } = fakeSupabase({
        properties: { data: { id: "prop-1" }, error: null },
        conversations: [{ data: { id: "conv-old" }, error: null }],
      });
      expect(await saveLead(db, partial, undefined, { formAnswers })).toEqual({ status: "duplicate", id: "conv-old" });
      expect(queries[1].calls).toEqual(expect.arrayContaining([
        ["eq", "phone", "972501234567"],
        ["is", "check_in", null],
        ["eq", "form_answers->>raw_dates", "סוף אוגוסט"],
      ]));
    });

    it("dedupes on dates when only the guests are missing", async () => {
      const { db, queries } = fakeSupabase({
        properties: { data: { id: "prop-1" }, error: null },
        conversations: [{ data: null, error: null }, { data: { id: "conv-4" }, error: null }],
      });
      await saveLead(db, { ...lead, adults: null, children: null, infants: null }, () => "P2", { formAnswers });
      expect(queries[1].calls).toContainEqual(["eq", "check_in", "2026-12-10"]);
      expect(queries[1].calls.some(([m]) => m === "is")).toBe(false);
    });

    it("does not write form_answers when none are given", async () => {
      const { db, queries } = fakeSupabase({
        properties: { data: { id: "prop-1" }, error: null },
        conversations: [{ data: null, error: null }, { data: { id: "conv-5" }, error: null }],
      });
      await saveLead(db, lead, () => "P3");
      const row = queries[2].calls.find(([m]) => m === "insert")?.[1] as Record<string, unknown>;
      expect(row).not.toHaveProperty("form_answers");
    });
  });
});
