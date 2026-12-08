import { describe, expect, it } from "vitest";
import { assertLocalUrl, buildWebhookPayload, DEFAULT_URL, parseArgs, toWaId } from "./simulate";

describe("toWaId", () => {
  it("converts local and international formats to WhatsApp ids", () => {
    expect(toWaId("050-123-4567")).toBe("972501234567");
    expect(toWaId("+972 50 123 4567")).toBe("972501234567");
    expect(toWaId("00972501234567")).toBe("972501234567");
    expect(toWaId("972501234567")).toBe("972501234567");
  });

  it("rejects garbage", () => {
    expect(() => toWaId("abc")).toThrow();
  });
});

describe("assertLocalUrl", () => {
  it("allows localhost", () => {
    expect(() => assertLocalUrl("http://localhost:3000/api/webhook")).not.toThrow();
    expect(() => assertLocalUrl("http://127.0.0.1:3000/api/webhook")).not.toThrow();
  });

  it("refuses remote hosts", () => {
    expect(() => assertLocalUrl("https://hostwise.vercel.app/api/webhook")).toThrow(/localhost/);
    expect(() => assertLocalUrl("http://localhost.evil.com/api/webhook")).toThrow(/localhost/);
  });
});

describe("parseArgs", () => {
  it("reads flags in both --key value and --key=value forms", () => {
    expect(parseArgs(["--from", "0501234567", "--text=כן"], {})).toEqual({
      from: "972501234567", text: "כן", name: "Simulator", url: DEFAULT_URL,
    });
  });

  it("falls back to env vars", () => {
    const o = parseArgs([], { SIM_FROM: "0521111111", SIM_NAME: "Dana", SIM_URL: "http://127.0.0.1:4000/api/webhook" });
    expect(o).toEqual({ from: "972521111111", text: null, name: "Dana", url: "http://127.0.0.1:4000/api/webhook" });
  });

  it("requires a sender", () => {
    expect(() => parseArgs(["--text", "hi"], {})).toThrow(/--from/);
  });

  it("rejects unknown options, missing values and remote URLs", () => {
    expect(() => parseArgs(["--from", "0501234567", "--bogus", "1"], {})).toThrow(/Unknown/);
    expect(() => parseArgs(["--from"], {})).toThrow(/Missing value/);
    expect(() => parseArgs(["--from", "0501234567", "--url", "https://example.com/api/webhook"], {})).toThrow();
  });
});

describe("buildWebhookPayload", () => {
  it("matches the shape the webhook route reads", () => {
    const p = buildWebhookPayload("972501234567", "אשר ABC123", "Dana", new Date("2026-12-08T10:00:00Z"));
    const value = p.entry[0].changes[0].value;
    const message = value.messages[0];
    expect(p.object).toBe("whatsapp_business_account");
    expect(message).toMatchObject({ from: "972501234567", type: "text", text: { body: "אשר ABC123" }, timestamp: "1796724000" });
    expect(message.id).toMatch(/^wamid\.SIM[0-9a-f]{32}$/);
    expect(value.contacts[0]).toEqual({ profile: { name: "Dana" }, wa_id: "972501234567" });
  });
});
