/** Read a reply that should be JSON. Models often wrap it in a code fence. Throws on anything else. */
export function jsonReply(text: string): unknown {
  const trimmed = text.trim();
  return JSON.parse(/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)?.[1] ?? trimmed);
}
