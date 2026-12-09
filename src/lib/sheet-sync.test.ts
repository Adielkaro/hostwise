import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { loadSheetsUrl, syncAllSheets, syncPropertySheet } from "./sheet-sync";
import { fakeSupabase, type FakeResult } from "./test-utils/fake-supabase";

const TODAY = "2026-12-09";
const SHEET = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit#gid=5";
const HEADER = "חותמת זמן,שם,טלפון,תאריך כניסה,תאריך יציאה,מבוגרים";
const ROW_DANA = "t,דנה כהן,050-123-4567,15/12/2026,17/12/2026,2";
const ROW_YOSSI = "t,יוסי לוי,0541234567,20/12/2026,22/12/2026,3";
const ROW_BAD_PHONE = "t,רון,12345,20/12/2026,22/12/2026,2";
const ROW_PAST = "t,מיכל,0521234567,01/12/2026,03/12/2026,2";

function csvResponse(body: string, contentType = "text/csv; charset=utf-8", status = 200): Response {
  return new Response(body, { status, headers: { "content-type": contentType } });
}

function fetchReturning(response: Response | Error) {
  return vi.fn<typeof fetch>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
}

const PROPERTY_FOUND: FakeResult = { data: { id: "prop-1" }, error: null };
const NO_DUPLICATE: FakeResult = { data: null, error: null };
const DUPLICATE: FakeResult = { data: { id: "conv-old" }, error: null };
const inserted = (id: string): FakeResult => ({ data: { id }, error: null });

let logs: MockInstance[];
beforeEach(() => {
  logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")].map((s) =>
    s.mockImplementation(() => {}),
  );
});
afterEach(() => vi.restoreAllMocks());

function loggedText(): string {
  return logs.flatMap((s) => s.mock.calls.flat()).map(String).join("\n");
}

describe("syncPropertySheet", () => {
  it("creates new leads, counts duplicates and rejected rows, and fetches the CSV export URL", async () => {
    const csv = [HEADER, ROW_DANA, ROW_YOSSI, ROW_BAD_PHONE, ROW_PAST].join("\n");
    const fetchFn = fetchReturning(csvResponse(csv));
    const { db, queries } = fakeSupabase({
      properties: [PROPERTY_FOUND, PROPERTY_FOUND],
      conversations: [NO_DUPLICATE, inserted("conv-1"), DUPLICATE],
    });

    const report = await syncPropertySheet("prop-1", SHEET, { db, fetchFn, today: TODAY });

    expect(report).toEqual({
      property_id: "prop-1",
      ok: true,
      rows_read: 4,
      created: 1,
      duplicates: 1,
      rejected: 2,
      rejection_reasons: { invalid_phone: 1, past_check_in: 1 },
    });
    expect(fetchFn.mock.calls[0][0]).toBe(
      "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/export?format=csv&gid=5",
    );
    const insert = queries.find((q) => q.calls.some(([m]) => m === "insert"));
    expect(insert?.calls.find(([m]) => m === "insert")?.[1]).toMatchObject({
      property_id: "prop-1", phone: "972501234567", check_in: "2026-12-15", check_out: "2026-12-17", status: "new",
    });
  });

  it("never logs names or phone numbers", async () => {
    const csv = [HEADER, ROW_DANA, ROW_BAD_PHONE].join("\n");
    const { db } = fakeSupabase({ properties: PROPERTY_FOUND, conversations: [NO_DUPLICATE, inserted("c")] });
    await syncPropertySheet("prop-1", SHEET, { db, fetchFn: fetchReturning(csvResponse(csv)), today: TODAY });
    const text = loggedText();
    for (const secret of ["דנה", "רון", "0501234567", "050-123-4567", "972501234567", "12345"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("rejects a link that is not a Google Sheet without fetching", async () => {
    const fetchFn = fetchReturning(csvResponse(""));
    const { db } = fakeSupabase({});
    const report = await syncPropertySheet("prop-1", "https://example.com/sheet.csv", { db, fetchFn, today: TODAY });
    expect(report).toMatchObject({ ok: false, error: "invalid_url" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("reports a private sheet (Google returns an HTML page)", async () => {
    const { db } = fakeSupabase({});
    const fetchFn = fetchReturning(csvResponse("<html>Sign in</html>", "text/html; charset=utf-8"));
    const report = await syncPropertySheet("prop-1", SHEET, { db, fetchFn, today: TODAY });
    expect(report).toMatchObject({ ok: false, error: "not_public", rows_read: 0 });
  });

  it.each([
    ["an HTTP error", csvResponse("", "text/html", 404)],
    ["a network error", new TypeError("fetch failed")],
  ])("reports %s as fetch_failed", async (_label, response) => {
    const { db } = fakeSupabase({});
    const report = await syncPropertySheet("prop-1", SHEET, { db, fetchFn: fetchReturning(response), today: TODAY });
    expect(report).toMatchObject({ ok: false, error: "fetch_failed" });
  });

  it("reports missing columns", async () => {
    const { db } = fakeSupabase({});
    const fetchFn = fetchReturning(csvResponse("שם,טלפון\nדנה,0501234567"));
    const report = await syncPropertySheet("prop-1", SHEET, { db, fetchFn, today: TODAY });
    expect(report).toMatchObject({ ok: false, error: "missing_columns", missing_columns: ["check_in", "check_out", "adults"] });
  });

  it("stops on an unknown property", async () => {
    const { db } = fakeSupabase({ properties: { data: null, error: null } });
    const fetchFn = fetchReturning(csvResponse([HEADER, ROW_DANA, ROW_YOSSI].join("\n")));
    const report = await syncPropertySheet("prop-x", SHEET, { db, fetchFn, today: TODAY });
    expect(report).toMatchObject({ ok: false, error: "unknown_property", created: 0 });
  });

  it("stops on a database error and does not log its details", async () => {
    const { db } = fakeSupabase({
      properties: PROPERTY_FOUND,
      conversations: [NO_DUPLICATE, { data: null, error: { message: "Key (phone)=(972501234567) exists" } }],
    });
    const fetchFn = fetchReturning(csvResponse([HEADER, ROW_DANA, ROW_YOSSI].join("\n")));
    const report = await syncPropertySheet("prop-1", SHEET, { db, fetchFn, today: TODAY });
    expect(report).toMatchObject({ ok: false, error: "save_failed", rows_read: 2, created: 0 });
    expect(loggedText()).not.toContain("972501234567");
  });
});

describe("loadSheetsUrl", () => {
  it("returns the link or null", async () => {
    expect(await loadSheetsUrl(fakeSupabase({ property_connections: { data: { sheets_url: SHEET }, error: null } }).db, "p")).toBe(SHEET);
    expect(await loadSheetsUrl(fakeSupabase({ property_connections: { data: { sheets_url: " " }, error: null } }).db, "p")).toBeNull();
    expect(await loadSheetsUrl(fakeSupabase({ property_connections: { data: null, error: null } }).db, "p")).toBeNull();
  });

  it("throws on a database error", async () => {
    const { db } = fakeSupabase({ property_connections: { data: null, error: { message: "boom" } } });
    await expect(loadSheetsUrl(db, "p")).rejects.toThrow("Failed to load property connection");
  });
});

describe("syncAllSheets", () => {
  it("syncs each property with a link and adds up the totals", async () => {
    const { db } = fakeSupabase({
      property_connections: {
        data: [
          { property_id: "prop-1", sheets_url: SHEET },
          { property_id: "prop-2", sheets_url: "https://example.com/not-a-sheet" },
          { property_id: "prop-3", sheets_url: "" },
        ],
        error: null,
      },
      properties: PROPERTY_FOUND,
      conversations: [NO_DUPLICATE, inserted("conv-1")],
    });
    const fetchFn = fetchReturning(csvResponse([HEADER, ROW_DANA, ROW_BAD_PHONE].join("\n")));

    const result = await syncAllSheets({ db, fetchFn, today: TODAY });

    expect(result).toMatchObject({ properties: 2, created: 1, duplicates: 0, rejected: 1, failed_properties: 1 });
    expect(result.results.map((r) => [r.property_id, r.ok, r.error])).toEqual([
      ["prop-1", true, undefined],
      ["prop-2", false, "invalid_url"],
    ]);
  });

  it("returns zero properties when none have a link", async () => {
    const { db } = fakeSupabase({ property_connections: { data: [], error: null } });
    expect(await syncAllSheets({ db, today: TODAY })).toEqual({
      properties: 0, created: 0, duplicates: 0, rejected: 0, failed_properties: 0, results: [],
    });
  });

  it("throws when the connections cannot be loaded", async () => {
    const { db } = fakeSupabase({ property_connections: { data: null, error: { message: "boom" } } });
    await expect(syncAllSheets({ db, today: TODAY })).rejects.toThrow("Failed to load property connections");
  });
});
