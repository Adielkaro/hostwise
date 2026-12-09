import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FIELD_TITLES, buildTitleLookup, normalizeTitle, toIsoDate, toLang } from "./lead-fields";

describe("FIELD_TITLES", () => {
  it("matches the copy in docs/apps-script-leads.gs", () => {
    const gsPath = fileURLToPath(new URL("../../docs/apps-script-leads.gs", import.meta.url));
    const source = readFileSync(gsPath, "utf8");
    const literal = source.match(/var FIELD_TITLES = (\{[\s\S]*?\n\});/)?.[1];
    expect(literal, "FIELD_TITLES not found in the Apps Script").toBeDefined();
    // The literal is plain data (keys and string arrays); evaluate it as an expression.
    const gsTitles = new Function(`return ${literal};`)() as unknown;
    expect(gsTitles).toEqual(FIELD_TITLES);
  });

  it("has no title mapped to two fields", () => {
    const all = Object.values(FIELD_TITLES).flat().map(normalizeTitle);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("normalizeTitle / buildTitleLookup", () => {
  it.each([
    ["  Phone Number ", "phone number"],
    ["טלפון *", "טלפון"],
    ["תאריך כניסה:", "תאריך כניסה"],
    ["‏תאריך  יציאה‎", "תאריך יציאה"],
    ["﻿שם", "שם"],
  ])("%j -> %j", (input, expected) => {
    expect(normalizeTitle(input)).toBe(expected);
  });

  it("maps every title to its field", () => {
    const lookup = buildTitleLookup();
    expect(lookup.get("מספר טלפון")).toBe("phone");
    expect(lookup.get("check in")).toBe("check_in");
    expect(lookup.get("תינוקות")).toBe("infants");
    expect(lookup.get("חותמת זמן")).toBeUndefined();
  });
});

describe("toIsoDate", () => {
  it.each([
    ["2026-12-15", "2026-12-15"],
    [" 2026-12-15 ", "2026-12-15"],
    ["15/12/2026", "2026-12-15"],
    ["5/1/2027", "2027-01-05"],
    ["05.01.2027", "2027-01-05"],
    ["5-1-2027", "2027-01-05"],
  ])("%s -> %s", (input, expected) => {
    expect(toIsoDate(input)).toBe(expected);
  });

  it("returns unknown formats unchanged so validation rejects them", () => {
    expect(toIsoDate("next friday")).toBe("next friday");
    expect(toIsoDate("15/12/26")).toBe("15/12/26");
    expect(toIsoDate("2026/12/15")).toBe("2026/12/15");
  });

  it("returns an empty string for empty input", () => {
    expect(toIsoDate("")).toBe("");
    expect(toIsoDate(null)).toBe("");
    expect(toIsoDate(undefined)).toBe("");
  });
});

describe("toLang", () => {
  it.each([
    ["English", "en"],
    ["אנגלית", "en"],
    ["en", "en"],
    ["עברית", "he"],
    ["Hebrew", "he"],
  ])("%s -> %s", (input, expected) => {
    expect(toLang(input)).toBe(expected);
  });

  it("falls back for empty or unknown answers", () => {
    expect(toLang("")).toBe("he");
    expect(toLang("français")).toBe("he");
    expect(toLang(undefined, "en")).toBe("en");
  });
});
