import type { ReactNode } from "react";

/** A button that shows an icon and is named by its label. `pressed` makes it a toggle. */
export function IconButton({
  label,
  pressed,
  onClick,
  className = "",
  children,
}: {
  readonly label: string;
  readonly pressed?: boolean;
  readonly onClick: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={`mint-icon-btn ${className}`}
    >
      {children}
    </button>
  );
}
