/** A matched record the person can tap to see in full. */
export interface AssistantCard { no: string; name: string; detail: string; status: string }
/** A change the assistant prepared; it is saved only after the person confirms it. */
export interface AssistantAction {
  id: string; action: string; args: string; title: string; fields: { label: string; value: string }[]; notes: string[];
  /** For a spreadsheet: rows that will not be saved, with the reason, and every row that will. */
  skipped?: string[]; table?: { head: string[]; rows: string[][] };
}
export interface ActionLink { href: string; label: string }
export interface ActionResult { ok: boolean; message: string; link?: ActionLink; saved?: number; failed?: string[] }
export type AssistantError = "not_configured" | "busy" | "failed" | "limit";
export interface AssistantResult { reply: string; cards: AssistantCard[]; actions?: AssistantAction[]; error?: AssistantError }
export interface VoiceResult { text: string; error?: AssistantError }
