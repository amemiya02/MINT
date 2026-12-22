import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../ui/controls.tsx";
import type { IconName } from "../ui/Icon.tsx";
import { MessageField } from "./MessageField.tsx";

/** One line to write about the thing above it. It takes the focus when it opens. */
export function InlineMessage({
  label,
  initial = "",
  hint,
  submit,
  icon,
  disabled = false,
  onSubmit,
}: {
  readonly label: string;
  readonly initial?: string;
  readonly hint?: ReactNode;
  readonly submit: string;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  readonly onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <form
      className="mint-composer shrink-0"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && !disabled) onSubmit(text.trim());
      }}
    >
      <label className="block">
        <span className="mint-label block px-3 pt-2">{label}</span>
        <MessageField
          ref={input}
          className="min-h-0 pt-1"
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="mint-composer-bar justify-end">
        {hint && <p className="mint-hint min-w-0 flex-1">{hint}</p>}
        <Button
          type="submit"
          icon={icon}
          className="mint-btn-primary mint-btn-sm"
          disabled={disabled || !text.trim()}
        >
          {submit}
        </Button>
      </div>
    </form>
  );
}
