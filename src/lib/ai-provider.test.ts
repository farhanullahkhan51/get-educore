import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText } from "ai";
import { aiProviderError, createAssistantProvider, getChatModelId, GOOGLE_MODELS, selectChatProvider, withGoogleModels } from "./ai-provider.server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Google-only AI", () => {
  it("uses Google even if an OpenAI key is accidentally restored", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-google-key");
    vi.stubEnv("OPENAI_API_KEY", "test-unused-key");
    expect(await selectChatProvider()).toEqual({ provider: "gemini", model: "gemini-flash-lite-latest", apiKey: "test-google-key" });
  });

  it("stops when the Google key is missing instead of falling back", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "test-unused-key");
    expect(await selectChatProvider()).toBeNull();
  });

  it("does not allow environment overrides to select a paid model", () => {
    vi.stubEnv("ASSISTANT_MODEL", "gpt-5.6-sol");
    vi.stubEnv("ASSISTANT_FALLBACK_MODEL", "gemini-4-carbon");
    expect(getChatModelId()).toBe("gemini-flash-lite-latest");
    expect(GOOGLE_MODELS.every((m) => m.startsWith("gemini-"))).toBe(true);
  });

  it("sends model requests only to Google's endpoint", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request) => Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "Hello" }] }, finishReason: "STOP", index: 0 }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateText({ model: createAssistantProvider("test-key")(getChatModelId()), prompt: "Hello", maxRetries: 0 });
    expect(result.text).toBe("Hello");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent");
  });

  it("stops on Google quota exhaustion without another provider request", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      return Response.json({ error: { message: "Quota exhausted", status: "RESOURCE_EXHAUSTED", code: 429 } }, { status: 429 });
    }));
    const failure = await generateText({ model: createAssistantProvider("test-key")(getChatModelId()), prompt: "Hello", maxRetries: 0 }).catch((error: unknown) => aiProviderError(error));
    expect(failure).toEqual({ status: 429, message: "Google's free AI quota is exhausted or temporarily rate-limited. Please try again later. No backup provider was used." });
    expect(urls).toEqual(["https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent"]);
  });

  it("moves to the next free Google model when one is busy, and never leaves Google", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      if (urls.length === 1) return Response.json({ error: { message: "Quota", status: "RESOURCE_EXHAUSTED", code: 429 } }, { status: 429 });
      if (urls.length === 2) return Response.json({ error: { message: "Overloaded", status: "UNAVAILABLE", code: 503 } }, { status: 503 });
      return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: "Hello" }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } });
    }));
    const r = await withGoogleModels((id) => generateText({ model: createAssistantProvider("test-key")(id), prompt: "Hello", maxRetries: 0 }));
    expect(r.value.text).toBe("Hello");
    expect(r.model).toBe("gemini-flash-latest");
    expect(urls).toEqual(GOOGLE_MODELS.map((m) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`));
  });

  it("stops after the last Google model, and at once when the key is refused", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(String(url)); return Response.json({ error: { message: "Quota", status: "RESOURCE_EXHAUSTED", code: 429 } }, { status: 429 }); }));
    await expect(withGoogleModels((id) => generateText({ model: createAssistantProvider("k")(id), prompt: "Hi", maxRetries: 0 }))).rejects.toMatchObject({ statusCode: 429 });
    expect(urls).toHaveLength(GOOGLE_MODELS.length);
    urls.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(String(url)); return Response.json({ error: { message: "Bad key", status: "PERMISSION_DENIED", code: 403 } }, { status: 403 }); }));
    await expect(withGoogleModels((id) => generateText({ model: createAssistantProvider("k")(id), prompt: "Hi", maxRetries: 0 }))).rejects.toMatchObject({ statusCode: 403 });
    expect(urls).toHaveLength(1);
  });

  it("explains Google outages without promising a fallback", () => {
    expect(aiProviderError(new Error("Unavailable"))).toEqual({ status: 502, message: "Google AI is temporarily unavailable. Please try again later. No backup provider was used." });
  });
});