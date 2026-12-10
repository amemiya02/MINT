import { useT } from "../i18n/index.ts";
import { materialLabel } from "./material-display.ts";
import { MaterialPreview } from "./TaskContext.tsx";
import type { NamedMaterial } from "./writing-sender.ts";

/** Collapsible disclosure list of named writing materials and their previews. */
export function MaterialDisclosureList({
  materials,
  className = "mint-disclosure",
}: {
  readonly materials: readonly NamedMaterial[];
  readonly className?: string;
}) {
  const t = useT();
  return (
    <>
      {materials.map((material, position) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Materials preserve send order and names may repeat.
        <details key={`${material.name}:${position}`} className={className}>
          <summary>{materialLabel(material, t)}</summary>
          <MaterialPreview material={material} />
        </details>
      ))}
    </>
  );
}
