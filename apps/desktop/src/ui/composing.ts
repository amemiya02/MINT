import type { KeyboardEvent } from "react";

/**
 * Whether a key belongs to an input method that is composing, e.g. the Enter that picks a
 * candidate. WebKit ends the composition before that Enter arrives and marks it with 229.
 */
export const isComposing = (event: KeyboardEvent) =>
  event.nativeEvent.isComposing || event.keyCode === 229;
