import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Google's free-tier Gemini models, fastest first. The next one is tried only when Google says a model is
 * overloaded, unknown, rate-limited or does not answer in time. Never accept an override or a paid model here.
 */
export const GOOGLE_MODELS = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-flash-latest"] as const;

export function getChatModelId(): string {
  return GOOGLE_MODELS[0];
}

/** Whether a failed Google call may be repeated on the next Google model. Everything else stops. */
export function canTryNextModel(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  if (name === "TimeoutError" || name === "AbortError") return true;
  const status = "statusCode" in error ? Number(error.statusCode) : 0;
  return status === 503 || status === 404 || status === 429;
}

/** Runs one Google call, moving down the model list only for the failures above. */
export async function withGoogleModels<T>(call: (model: string) => Promise<T>, startAt = 0): Promise<{ value: T; model: string; index: number }> {
  let last: unknown;
  for (let i = startAt; i < GOOGLE_MODELS.length; i++) {
    const model = GOOGLE_MODELS[i] ?? GOOGLE_MODELS[0];
    try {
      return { value: await call(model), model, index: i };
    } catch (error) {
      last = error;
      console.error("[assistant] Google model unavailable", model, error instanceof Error ? error.message.slice(0, 300) : error);
      if (!canTryNextModel(error)) break;
    }
  }
  throw last;
}

export function getGeminiKey(): string | undefined {
  return process.env["GEMINI_API_KEY"]?.trim() || undefined;
}

/** Native Google API only; preserves signatures for multi-step tool calls. */
export function createAssistantProvider(apiKey: string) {
  return createGoogleGenerativeAI({ apiKey });
}

export type SelectedProvider = {
  provider: "gemini";
  model: string;
  apiKey: string;
};

/** Google only: no health probes, automatic provider switching or paid fallback. */
export async function selectChatProvider(): Promise<SelectedProvider | null> {
  const apiKey = getGeminiKey();
  return apiKey ? { provider: "gemini", model: getChatModelId(), apiKey } : null;
}

export function aiProviderError(error: unknown): { status: number; message: string } {
  const status = error && typeof error === "object" && "statusCode" in error
    ? Number(error.statusCode)
    : 502;
  if (status === 429) {
    return { status: 429, message: "Google's free AI quota is exhausted or temporarily rate-limited. Please try again later. No backup provider was used." };
  }
  if (status === 401 || status === 403) {
    return { status, message: "Google AI access is unavailable. Ask the platform owner to check the Google API key and project settings. No backup provider was used." };
  }
  return { status: 502, message: "Google AI is temporarily unavailable. Please try again later. No backup provider was used." };
}

/* -------------------- pricing -------------------- */

/** USD per 1M tokens. Unknown models fall back to the default entry. */
const RATES: Record<string, { input: number; output: number }> = {
  default: { input: 0.3, output: 2.5 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-flash-lite-latest": { input: 0.3, output: 2.5 },
  "gemini-flash-latest": { input: 0.3, output: 2.5 },
  "gpt-5.6-sol": { input: 1.25, output: 10 },
  "gpt-5.6-terra": { input: 0.5, output: 4 },
  "gpt-5.6-luna": { input: 0.1, output: 0.8 },
  "gpt-5.5": { input: 1.25, output: 10 },
  "gpt-5.4": { input: 1.25, output: 10 },
  "gpt-5.4-mini": { input: 0.25, output: 2 },
  "gpt-4o-transcribe": { input: 2.5, output: 10 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-2.0-flash": { input: 0.1, output: 0.4 },
};

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const rate = RATES[model] ?? RATES["default"]!;
  return (inputTokens / 1_000_000) * rate.input + (outputTokens / 1_000_000) * rate.output;
}


/* -------------------- usage + caps -------------------- */

export type UsageFeature = "chat" | "voice";

export type CapState = {
  allowed: boolean;
  nearLimit: boolean;
  requests: number;
  costUsd: number;
  requestCap: number | null;
  costCap: number | null;
};

function monthStart(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export async function resolveTenantId(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<string | null> {
  const { data } = await supabase.from("profiles").select("tenant_id").eq("id", userId).maybeSingle();
  return data?.tenant_id ?? null;
}

/**
 * Sum this month's usage for the tenant and compare it against its allowance.
 * Runs before any model call, so a blocked request costs nothing.
 */
export async function checkTenantCap(
  supabase: SupabaseClient<Database>,
  tenantId: string | null,
): Promise<CapState> {
  const idle: CapState = {
    allowed: true,
    nearLimit: false,
    requests: 0,
    costUsd: 0,
    requestCap: null,
    costCap: null,
  };
  if (!tenantId) return idle;

  const [{ data: limit }, { data: rows }] = await Promise.all([
    supabase
      .from("ai_usage_limits")
      .select("monthly_request_cap, monthly_cost_cap_usd, enabled")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    supabase
      .from("ai_usage")
      .select("requests, cost_usd")
      .eq("tenant_id", tenantId)
      .gte("usage_date", monthStart()),
  ]);

  const requests = (rows ?? []).reduce((sum, r) => sum + (r.requests ?? 0), 0);
  const costUsd = (rows ?? []).reduce((sum, r) => sum + Number(r.cost_usd ?? 0), 0);

  if (!limit || limit.enabled === false) {
    return { ...idle, requests, costUsd };
  }

  const requestCap = limit.monthly_request_cap ?? null;
  const costCap = limit.monthly_cost_cap_usd === null ? null : Number(limit.monthly_cost_cap_usd);

  const ratios = [
    requestCap && requestCap > 0 ? requests / requestCap : 0,
    costCap && costCap > 0 ? costUsd / costCap : 0,
  ];
  const worst = Math.max(...ratios);

  return {
    allowed: worst < 1,
    nearLimit: worst >= 0.8 && worst < 1,
    requests,
    costUsd,
    requestCap,
    costCap,
  };
}

export const CAP_REACHED_MESSAGE =
  "Your institution has reached its monthly AI allowance. Please contact your administrator.";

/** Record one assistant request. Never throws — metering must not break a reply. */
export async function recordUsage(params: {
  tenantId: string | null;
  userId: string;
  feature: UsageFeature;
  model: string;
  inputTokens: number;
  outputTokens: number;
}): Promise<void> {
  if (!params.tenantId) return;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cost = estimateCostUsd(params.model, params.inputTokens, params.outputTokens);
    const { error } = await supabaseAdmin.from("ai_usage").insert({
      tenant_id: params.tenantId,
      user_id: params.userId,
      feature: params.feature,
      model: params.model,
      requests: 1,
      input_tokens: Math.round(params.inputTokens),
      output_tokens: Math.round(params.outputTokens),
      cost_usd: Number(cost.toFixed(6)),
    });
    if (error) console.error("[usage] insert failed", error.message);
  } catch (error) {
    console.error("[usage] insert threw", error);
  }
}
