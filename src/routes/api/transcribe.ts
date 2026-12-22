import { generateText } from "ai";
import { createFileRoute } from "@tanstack/react-router";
import { getRequestUser } from "@/lib/supabase-request.server";
import {
  CAP_REACHED_MESSAGE,
  checkTenantCap,
  getChatModelId,
  createAssistantProvider,
  aiProviderError,
  getGeminiKey,
  recordUsage,
  resolveTenantId,
} from "@/lib/ai-provider.server";

const MAX_BYTES = 20 * 1024 * 1024;

/** Google-only transcription with native audio support. */
async function transcribeWithGemini(apiKey: string, audio: File, instruction: string) {
  const model = getChatModelId();
  const result = await generateText({
    model: createAssistantProvider(apiKey)(model),
    maxRetries: 0,
    messages: [{
      role: "user",
      content: [
        { type: "text", text: instruction },
        { type: "file", data: new Uint8Array(await audio.arrayBuffer()), mediaType: audio.type || "audio/wav" },
      ],
    }],
  });
  return {
    model,
    text: result.text,
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
  };
}

export const Route = createFileRoute("/api/transcribe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await getRequestUser(request);
        if (!auth) return new Response("Unauthorized", { status: 401 });

        const geminiKey = getGeminiKey();
        if (!geminiKey) return new Response("AI is not configured", { status: 500 });

        const tenantId = await resolveTenantId(auth.supabase, auth.userId);
        const cap = await checkTenantCap(auth.supabase, tenantId);
        if (!cap.allowed) return new Response(CAP_REACHED_MESSAGE, { status: 429 });



        const form = await request.formData();
        const audio = form.get("audio");
        if (!(audio instanceof File) || audio.size === 0) {
          return new Response("Audio file is required", { status: 400 });
        }
        if (audio.size > MAX_BYTES) {
          return new Response("Recording is too long", { status: 413 });
        }

        const requested = String(form.get("language") ?? "auto");
        const language = requested === "en" || requested === "ur" ? requested : null;

        const instruction = language
          ? language === "en"
            ? "Transcribe this recording verbatim in English using Latin script. Never output Urdu script. Reply with the transcript only."
            : "Transcribe this recording verbatim in Urdu using Urdu script. Never transliterate into Latin script. Reply with the transcript only."
          : "Transcribe this recording verbatim in the language actually spoken. If the speaker uses English, output English in Latin script. If the speaker uses Urdu, output Urdu in Urdu script. Never translate or transliterate between the two. Reply with the transcript only.";


        const finish = async (result: {
          model: string;
          text: string;
          inputTokens: number;
          outputTokens: number;
        }) => {
          await recordUsage({
            tenantId,
            userId: auth.userId,
            feature: "voice",
            model: result.model,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
          });
          return Response.json({ text: result.text });
        };

        try {
          return await finish(await transcribeWithGemini(geminiKey, audio, instruction));
        } catch (error) {
          console.error("[transcribe] Google request failed", error);
          const failure = aiProviderError(error);
          return new Response(failure.message, { status: failure.status });
        }


      },
    },
  },
});
