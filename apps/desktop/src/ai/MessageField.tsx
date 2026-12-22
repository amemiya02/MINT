import { type ComponentProps, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { isComposing } from "../ui/composing.ts";

/**
 * Where the author writes to a model or about its work. It grows with the text; Enter sends it,
 * and Shift+Enter starts a new line.
 */
export function MessageField({
  ref,
  className = "",
  onKeyDown,
  ...props
}: ComponentProps<"textarea">) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => field.current as HTMLTextAreaElement);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The text decides the height.
  useLayoutEffect(() => {
    // The style sheet does this where the web view can size a field to its text (macOS 26).
    if (!field.current || CSS.supports("field-sizing", "content")) return;
    field.current.style.height = "auto";
    field.current.style.height = `${field.current.scrollHeight}px`;
  }, [props.value]);
  return (
    <textarea
      {...props}
      ref={field}
      rows={1}
      className={`mint-composer-input mint-scroll ${className}`}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.key !== "Enter" || event.shiftKey) return;
        if (event.defaultPrevented || isComposing(event)) return;
        event.preventDefault();
        event.currentTarget.form?.querySelector<HTMLElement>("[type=submit]:enabled")?.click();
      }}
    />
  );
}
