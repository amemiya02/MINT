import { type ReactNode, useId, useState } from "react";
import { Icon, type IconName } from "../ui/Icon.tsx";

export function ConnectionSection({
  title,
  children,
  preserveContent = false,
  icon,
}: {
  readonly icon?: IconName;
  readonly title: string;
  readonly children: ReactNode;
  readonly preserveContent?: boolean;
}) {
  const [disclosure, setDisclosure] = useState<"initial" | "open" | "closed">("initial");
  const open = disclosure === "open";
  const sectionId = useId();
  return (
    <section className="mint-card p-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={sectionId}
        onClick={() => setDisclosure(open ? "closed" : "open")}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-(--mint-radius-m) px-3 text-start text-[13px] font-medium hover:bg-(--mint-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--mint-accent)"
      >
        {icon && <Icon name={icon} className="text-(--mint-muted)" />}
        <span className="min-w-0 flex-1">{title}</span>
        <Icon
          name="chevronRight"
          size={14}
          className={`text-(--mint-muted) transition-transform ${open ? "rotate-90" : ""}`}
        />
      </button>
      <div
        id={sectionId}
        hidden={!open}
        className="border-t border-(--mint-line) px-3.5 pt-3 pb-3.5"
      >
        {(open || (preserveContent && disclosure === "closed")) && children}
      </div>
    </section>
  );
}
