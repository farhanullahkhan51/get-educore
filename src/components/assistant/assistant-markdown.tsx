import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Loaded only when an answer is on screen, so every other page stays light. */
export default function AssistantMarkdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>;
}
