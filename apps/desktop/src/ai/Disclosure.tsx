import { type ReactNode, useState } from "react";

/**
 * A line that opens to its details. It opens by itself when something in it needs the author, and
 * then stays open, so solving the problem does not close it under their hands.
 */
export function Disclosure({
  summary,
  title,
  needed = false,
  className = "",
  children,
}: {
  readonly summary: string;
  readonly title?: string;
  readonly needed?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(needed);
  const [wasNeeded, setWasNeeded] = useState(needed);
  if (needed !== wasNeeded) {
    setWasNeeded(needed);
    if (needed) setOpen(true);
  }
  return (
    <details
      className={`mint-disclosure min-w-0 open:space-y-2 ${className}`}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="wrap-anywhere" title={title}>
        {summary}
      </summary>
      {children}
    </details>
  );
}
