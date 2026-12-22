import { requestMaterials, type WritingRequest } from "./writing-sender.ts";

const encoder = new TextEncoder();

export function byteLength(text: string) {
  return encoder.encode(text).length;
}

/** How much manuscript and material a request carries, in UTF-8 bytes. */
export function materialBytes(
  request: Pick<WritingRequest, "selectedText" | "taskContext" | "folderDocuments">,
) {
  return requestMaterials(request).reduce(
    (total, { text, image }) => total + byteLength(text) + (image?.length ?? 0),
    byteLength(request.selectedText ?? ""),
  );
}
