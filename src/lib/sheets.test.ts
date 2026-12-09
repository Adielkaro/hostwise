import { describe, expect, it } from "vitest";
import { mapColumns, parseCsv, parseLeadSheet, rejectionReasons, toCsvExportUrl } from "./sheets";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-xyz";
const EXPORT = `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv`;

describe("toCsvExportUrl", () => {
  it.each([
    [`https://docs.google.com/spreadsheets/d/${ID}/edit`, EXPORT],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing`, EXPORT],
    [`https://docs.google.com/spreadsheets/d/${ID}`, EXPORT],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=123456`, `${EXPORT}&gid=123456`],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=42#gid=42`, `${EXPORT}&gid=42`],
    [`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=7`, `${EXPORT}&gid=7`],
    [`  https://docs.google.com/spreadsheets/d/${ID}/view  `, EXPORT],
    [
      "https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc_DEF-123/pubhtml?gid=9&single=true",
      "https://docs.google.com/spreadsheets/d/e/2PACX-1vQabc_DEF-123/pub?output=csv&gid=9",
    ],
  ])("%s", (input, expected) => {
    expect(toCsvExportUrl(input)).toBe(expected);
  });

  it("ignores a non-numeric gid", () => {
    expect(toCsvExportUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=abc`)).toBe(EXPORT);
  });

  it.each([
    "",
    null,
    undefined,
    "not a url",
    `http://docs.google.com/spreadsheets/d/${ID}/edit`, // not https
    `https://evil.example.com/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com.evil.example/spreadsheets/d/${ID}/edit`,
    `https://docs.google.com/document/d/${ID}/edit`, // a Doc, not a Sheet
    "https://docs.google.com/spreadsheets/d/short/edit",
  ])("rejects %s", (input) => {
    expect(toCsvExportUrl(input)).toBeNull();
  });
});

describe("parseCsv", () => {
  it("parses plain rows with LF and CRLF", () => {
    expect(parseCsv("a,b,c\n1,2,3\r\n4,5,6")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
      ["4", "5", "6"],
    ]);
  });

  it("handles quoted commas, doubled quotes and newlines inside cells", () => {
    expect(parseCsv('name,note\n"Cohen, Dana","said ""hi""\nthen left"\nx,y\n')).toEqual([
      ["name", "note"],
      ["Cohen, Dana", 'said "hi"\nthen left'],
      ["x", "y"],
    ]);
  });

  it("keeps empty cells and blank lines, and ignores one trailing newline", () => {
    expect(parseCsv("a,,c\n\n,,\n")).toEqual([["a", "", "c"], [""], ["", "", ""]]);
  });

  it("strips a BOM", () => {
    expect(parseCsv("﻿שם,טלפון")).toEqual([["שם", "טלפון"]]);
  });

  it("returns no rows for empty input", () => {
    expect(parseCsv("")).toEqual([]);
  });
});

describe("mapColumns", () => {
  it("maps Hebrew and English titles and ignores unknown columns", () => {
    const { columns, missing } = mapColumns(["חותמת זמן", "שם מלא", "Phone Number", "תאריך כניסה *", "Check-out", "מבוגרים"]);
    expect(columns).toEqual({ name: 1, phone: 2, check_in: 3, check_out: 4, adults: 5 });
    expect(missing).toEqual([]);
  });

  it("reports missing required columns", () => {
    expect(mapColumns(["שם", "טלפון", "ילדים"]).missing).toEqual(["check_in", "check_out", "adults"]);
  });

  it("uses the first matching column", () => {
    expect(mapColumns(["טלפון", "נייד"]).columns.phone).toBe(0);
  });
});

const TODAY = "2026-12-09";
const HEADER = "חותמת זמן,שם מלא,טלפון,תאריך כניסה,תאריך יציאה,מבוגרים,ילדים,תינוקות,שפה";

describe("parseLeadSheet", () => {
  it("turns valid rows into leads (D/M/YYYY dates, optional fields, language)", () => {
    const csv = [
      HEADER,
      '15/12/2026 10:00:00,"כהן, דנה",050-123-4567,15/12/2026,17/12/2026,2,1,,English',
      "15/12/2026 11:00:00,,0541234567,2027-01-05,2027-01-08,4,,,",
    ].join("\n");
    const result = parseLeadSheet(csv, "prop-1", TODAY);
    expect(result).toEqual({
      ok: true,
      rows: [
        {
          row: 2,
          ok: true,
          lead: {
            property_id: "prop-1", name: "כהן, דנה", phone: "972501234567", check_in: "2026-12-15",
            check_out: "2026-12-17", adults: 2, children: 1, infants: 0, lang: "en",
          },
        },
        {
          row: 3,
          ok: true,
          lead: {
            property_id: "prop-1", name: null, phone: "972541234567", check_in: "2027-01-05",
            check_out: "2027-01-08", adults: 4, children: 0, infants: 0, lang: "he",
          },
        },
      ],
    });
  });

  it("returns validation errors per row and keeps sheet row numbers across blank lines", () => {
    const csv = [HEADER, ",,,,,,,,", "x,דנה,123,15/12/2026,10/12/2026,0,,,"].join("\n");
    const result = parseLeadSheet(csv, "prop-1", TODAY);
    if (!result.ok) throw new Error("expected ok");
    expect(result.rows).toHaveLength(1);
    const [row] = result.rows;
    expect(row.row).toBe(3);
    expect(row.ok).toBe(false);
    if (row.ok) return;
    expect(rejectionReasons(row.errors).sort()).toEqual(["invalid_dates", "invalid_guests", "invalid_phone"]);
  });

  it("rejects dates it cannot read", () => {
    const csv = [HEADER, "x,,0501234567,next week,17/12/2026,2,,,"].join("\n");
    const result = parseLeadSheet(csv, "prop-1", TODAY);
    if (!result.ok || result.rows[0].ok) throw new Error("expected a rejected row");
    expect(rejectionReasons(result.rows[0].errors)).toEqual(["invalid_dates"]);
  });

  it("fails when required columns are missing", () => {
    expect(parseLeadSheet("שם,טלפון\nדנה,0501234567", "prop-1", TODAY)).toEqual({
      ok: false, error: "missing_columns", missing: ["check_in", "check_out", "adults"],
    });
  });

  it("fails on an empty sheet", () => {
    expect(parseLeadSheet("", "prop-1", TODAY)).toEqual({ ok: false, error: "empty" });
    expect(parseLeadSheet("\n\n", "prop-1", TODAY)).toEqual({ ok: false, error: "empty" });
  });

  it("returns no rows for a header-only sheet", () => {
    expect(parseLeadSheet(`${HEADER}\n`, "prop-1", TODAY)).toEqual({ ok: true, rows: [] });
  });
});

describe("rejectionReasons", () => {
  it("maps validateLead errors to generic reasons, each once", () => {
    expect(
      rejectionReasons([
        "phone must be an Israeli mobile number (05X... or +9725...)",
        "check_in is in the past",
        "check_out must be after check_in",
        "adults must be at least 1",
        "children must be a whole number between 0 and 50",
        "name is longer than 200 characters",
        'lang must be "he" or "en"',
        "something new",
      ]),
    ).toEqual(["invalid_phone", "past_check_in", "invalid_dates", "invalid_guests", "invalid_name", "invalid_lang", "other"]);
  });
});
