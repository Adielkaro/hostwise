import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeResult } from "@/lib/test-utils/fake-supabase";

const db = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase-server", () => ({ getServiceClient: () => db.current }));

import { POST } from "./route";

const SECRET = "test-leads-secret";

function request(body: unknown, secret: string | null = SECRET): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret !== null) headers["x-leads-secret"] = secret;
  return new Request("http://localhost/api/leads", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const LEAD = {
  property_id: "prop-1",
  name: "Dana",
  phone: "0501234567",
  check_in: "2099-01-10",
  check_out: "2099-01-12",
  adults: 2,
};

function useDb(results: Record<string, FakeResult | FakeResult[]>) {
  const fake = fakeSupabase(results);
  db.current = fake.db;
  return fake;
}

describe("POST /api/leads", () => {
  beforeEach(() => {
    vi.stubEnv("LEADS_SECRET", SECRET);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    db.current = null;
  });

  it("returns 401 without the header", async () => {
    expect((await POST(request(LEAD, null))).status).toBe(401);
  });

  it("returns 401 with a wrong secret", async () => {
    expect((await POST(request(LEAD, "wrong"))).status).toBe(401);
  });

  it("returns 401 when LEADS_SECRET is not configured, even with an empty header", async () => {
    vi.stubEnv("LEADS_SECRET", "");
    expect((await POST(request(LEAD, ""))).status).toBe(401);
    expect((await POST(request(LEAD, "anything"))).status).toBe(401);
  });

  it("does not touch the database when unauthorized", async () => {
    const { queries } = useDb({});
    await POST(request(LEAD, "wrong"));
    expect(queries).toHaveLength(0);
  });

  it("returns 400 for invalid JSON", async () => {
    expect((await POST(request("{not json"))).status).toBe(400);
  });

  it("returns 400 with details for an invalid lead", async () => {
    const res = await POST(request({ ...LEAD, phone: "123", adults: 0 }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.details.length).toBe(2);
  });

  it("creates a lead and returns 201", async () => {
    const { queries } = useDb({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [{ data: null, error: null }, { data: { id: "conv-1" }, error: null }],
    });
    const res = await POST(request(LEAD));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, duplicate: false, id: "conv-1" });
    const insert = queries[2].calls.find(([m]) => m === "insert");
    expect(insert?.[1]).toMatchObject({ phone: "972501234567", adults: 2, children: 0, infants: 0, lang: "he", status: "new" });
  });

  it("returns 200 with duplicate: true for a repeated lead", async () => {
    useDb({
      properties: { data: { id: "prop-1" }, error: null },
      conversations: [{ data: { id: "conv-old" }, error: null }],
    });
    const res = await POST(request(LEAD));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, duplicate: true, id: "conv-old" });
  });

  it("returns 400 for an unknown property", async () => {
    useDb({ properties: { data: null, error: null } });
    expect((await POST(request(LEAD))).status).toBe(400);
  });

  it("returns 500 without leaking the database error", async () => {
    useDb({ properties: { data: null, error: { message: "secret internal detail" } } });
    const res = await POST(request(LEAD));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret internal detail");
  });
});
