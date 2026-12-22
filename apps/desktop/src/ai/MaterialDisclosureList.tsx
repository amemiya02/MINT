import { useT } from "../i18n/index.ts";
import { materialLabel } from "./material-display.ts";
import type { NamedMaterial } from "./writing-sender.ts";

// A translucent well, so a preview reads the same on a tinted panel and on a white card.
export const materialTextClass = "mint-pre mint-scroll max-h-28";

export function MaterialPreview({ material }: { readonly material: NamedMaterial }) {
  const t = useT();
  return material.image ? (
    <img
      className="max-h-36 max-w-full rounded-(--mint-radius-s) object-contain"
      src={material.image}
      alt={materialLabel(material, t)}
    />
  ) : (
    <pre className={materialTextClass}>{material.text}</pre>
  );
}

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
