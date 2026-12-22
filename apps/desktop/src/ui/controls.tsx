import {
  type ChangeEvent,
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { type MessageKey, useT } from "../i18n/index.ts";
import { Icon, type IconName } from "./Icon.tsx";

/** A button with a visible label. `className` picks the variant, such as `mint-btn-primary`. */
export function Button({
  icon,
  className = "",
  children,
  ...props
}: ComponentProps<"button"> & { readonly icon?: IconName }) {
  return (
    <button type="button" {...props} className={`mint-btn ${className}`}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>
  );
}

export function CloseButton({ className = "", ...props }: ComponentProps<"button">) {
  const t = useT();
  return (
    <button type="button" {...props} className={`mint-icon-btn ${className}`}>
      <Icon name="close" />
      <span className="sr-only">{t("settings.close")}</span>
    </button>
  );
}

/** Tells the author what went wrong. Without a message there is nothing to tell. */
export function ErrorNotice({
  message,
  className = "",
}: {
  readonly message: MessageKey | false | null | undefined;
  readonly className?: string;
}) {
  const t = useT();
  return message ? (
    <p role="alert" className={`mint-notice mint-notice-error ${className}`}>
      {t(message)}
    </p>
  ) : null;
}

/** A named control: the label stands above it. */
export function Field({
  label,
  className = "",
  children,
}: {
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: The control is the child.
    <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <span className="mint-label">{label}</span>
      {children}
    </label>
  );
}

type Typed<Element extends "input" | "select" | "textarea"> = Omit<
  ComponentProps<Element>,
  "onChange"
> & {
  readonly label: string;
  /** Classes of the control itself; `className` is for the whole field. */
  readonly controlClass?: string;
  readonly onChange?: (value: string) => void;
};

export function TextField({
  label,
  className,
  controlClass = "w-full",
  onChange,
  ...props
}: Typed<"input">) {
  return (
    <Field label={label} className={className}>
      <input
        {...props}
        className={`mint-field ${controlClass}`}
        onChange={(event) => onChange?.(event.target.value)}
      />
    </Field>
  );
}

export function TextArea({
  label,
  className,
  controlClass = "w-full",
  onChange,
  ...props
}: Typed<"textarea">) {
  return (
    <Field label={label} className={className}>
      <textarea
        {...props}
        className={`mint-field ${controlClass}`}
        onChange={(event) => onChange?.(event.target.value)}
      />
    </Field>
  );
}

/** A named choice. The children are its options, after the one that stands for no choice yet. */
export function Select({
  label,
  className,
  controlClass = "w-full",
  none,
  onChange,
  children,
  ...props
}: Typed<"select"> & { readonly none?: string }) {
  return (
    <Field label={label} className={className}>
      <select
        {...props}
        className={`mint-field ${controlClass}`}
        onChange={(event) => onChange?.(event.target.value)}
      >
        {none !== undefined && <option value="">{none}</option>}
        {children}
      </select>
    </Field>
  );
}

/**
 * Has the keyboard while what the author opened gets ready. Without it, letters typed right after
 * the command would land in the document. The focus then goes back to where it was, so a dialog
 * that takes it from there also returns it there.
 */
export function HoldKeyboard() {
  const holder = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = holder.current;
    const before = document.activeElement;
    element?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement === element && before instanceof HTMLElement)
        before.focus({ preventScroll: true });
    };
  }, []);
  return <div ref={holder} tabIndex={-1} className="sr-only" />;
}

/** Says that MINT is busy with something. */
export function Working({ message }: { readonly message: MessageKey }) {
  const t = useT();
  return (
    <p role="status">
      <span className="mint-working">{t(message)}</span>
    </p>
  );
}

export function Checkbox({
  label,
  className = "",
  onChange,
  ...props
}: Omit<ComponentProps<"input">, "onChange"> & {
  readonly label: ReactNode;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className={`flex items-start gap-2 ${className}`}>
      <input
        type="checkbox"
        className="mint-check mt-px"
        {...props}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}
