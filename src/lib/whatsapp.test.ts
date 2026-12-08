import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isDryRun, sendWhatsAppText } from "./whatsapp";

describe("sendWhatsAppText", () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("WHATSAPP_TOKEN", "tok");
    vi.stubEnv("PHONE_NUMBER_ID", "123");
    vi.stubEnv("DRY_RUN", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockClear();
  });

  it("prints instead of sending when DRY_RUN=1", async () => {
    vi.stubEnv("DRY_RUN", "1");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await sendWhatsAppText("972501234567", "שלום")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[DRY_RUN] WhatsApp -> 972501234567"));
    expect(log.mock.calls[0][0]).toContain("שלום");
  });

  it("only treats exactly \"1\" as dry run", () => {
    vi.stubEnv("DRY_RUN", "true");
    expect(isDryRun()).toBe(false);
    vi.stubEnv("DRY_RUN", "1");
    expect(isDryRun()).toBe(true);
  });

  it("sends to the Graph API when DRY_RUN is not set", async () => {
    await sendWhatsAppText("972501234567", "hi");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v21.0/123/messages");
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok" });
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: "whatsapp", to: "972501234567", type: "text", text: { body: "hi" },
    });
  });

  it("sends nothing without credentials (unchanged behavior)", async () => {
    vi.stubEnv("WHATSAPP_TOKEN", "");
    expect(await sendWhatsAppText("972501234567", "hi")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
