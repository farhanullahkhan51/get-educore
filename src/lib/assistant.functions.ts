import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { runAssistant, transcribeVoice } from "./assistant.server";
import { executeAction } from "./assistant-actions.server";
import { actionConfirmSchema, assistantHistorySchema, voiceInputSchema } from "./assistant-history";

/** One assistant turn: the recent conversation in, the answer (and any record pick-list or change cards) out. */
export const askAssistant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => assistantHistorySchema.parse(d))
  .handler(async ({ data, context }) => runAssistant(context.supabase, context.userId, data.messages, { sheets: data.sheets ?? [] }));

/** Turns a recorded question into text with the school's own Google key; the text is then asked like a typed one. */
export const transcribeAssistantVoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => voiceInputSchema.parse(d))
  .handler(async ({ data, context }) => transcribeVoice(context.supabase, context.userId, data.audio, data.mime, data.lang));

/** Saves a change the person confirmed on its card. Rules are checked again here, with their own session. */
export const confirmAssistantAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => actionConfirmSchema.parse(d))
  .handler(async ({ data, context }) => executeAction(context.supabase, context.userId, data.action, data.args));
