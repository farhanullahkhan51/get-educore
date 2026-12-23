import { z } from "zod";

export const ASSISTANT_HISTORY_CONTENT_LIMIT = 4000;

/** Bound model context without rejecting (or shortening the displayed) long replies. */
export const assistantHistorySchema = z.object({
  messages: z.array(z.discriminatedUnion("role", [
    z.object({ role: z.literal("user"), content: z.string().min(1).max(ASSISTANT_HISTORY_CONTENT_LIMIT) }),
    z.object({ role: z.literal("assistant"), content: z.string().min(1).transform((content) => content.slice(0, ASSISTANT_HISTORY_CONTENT_LIMIT)) }),
  ])).min(1).max(40),
  /** Sheets of an attached spreadsheet, read in the browser: plain text cells only. */
  sheets: z.array(z.object({ name: z.string().trim().min(1).max(120), rows: z.array(z.array(z.string().max(300)).max(40)).max(400) })).max(5).optional(),
});
/** One recorded question: base64 audio (about a minute at most) and the recorder's container type. */
export const voiceInputSchema = z.object({
  audio: z.string().min(200).max(4_000_000).regex(/^[A-Za-z0-9+/=]+$/),
  mime: z.enum(["audio/webm", "audio/mp4", "audio/ogg", "audio/wav", "audio/mpeg", "audio/aac"]),
  lang: z.enum(["en", "ur"]),
});
/** Hindi (Devanagari) letters: the assistant reads and writes Urdu and English only. */
export const hasHindiScript = (text: string) => /[\u0900-\u097F]/.test(text);
/** A confirmed card: the action's name and the checked details exactly as the preview returned them. */
export const actionConfirmSchema = z.object({ action: z.string().regex(/^[a-z_]{3,40}$/), args: z.string().min(2).max(60_000) });
