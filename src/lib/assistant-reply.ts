// Reads a typed or spoken reply to a waiting change card.
// Only a reply that is nothing but a yes or a no answers the card; anything
// carrying more words ("ok but make it 12") is a correction and goes to the assistant.
const YES = new Set([
  "yes",
  "yeah",
  "yep",
  "ok",
  "okay",
  "confirm",
  "confirmed",
  "save",
  "sure",
  "haan",
  "han",
  "ji",
  "جی",
  "ہاں",
  "ٹھیک",
  "کنفرم",
  "محفوظ",
]);
const NO = new Set(["no", "nope", "cancel", "stop", "nahi", "nahin", "نہیں", "منسوخ"]);
const FILLER = new Set([
  "please",
  "plz",
  "it",
  "this",
  "that",
  "them",
  "all",
  "thanks",
  "thank",
  "you",
  "kar",
  "karo",
  "kardo",
  "do",
  "dein",
  "hai",
  "bilkul",
  "ہے",
  "کر",
  "دو",
  "دیں",
  "کریں",
]);

export function cardReply(text: string): "yes" | "no" | null {
  const words = text
    .toLowerCase()
    .replace(/[.,!?;:'"،۔؟]+/g, " ")
    .replace(/\bgo ahead\b/g, "ok")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > 6) return null;
  let yes = false;
  let no = false;
  for (const w of words) {
    if (YES.has(w)) yes = true;
    else if (NO.has(w)) no = true;
    else if (!FILLER.has(w)) return null;
  }
  if (yes === no) return null;
  return yes ? "yes" : "no";
}
