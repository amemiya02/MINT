import { useId, useLayoutEffect, useRef } from "react";
import { useT } from "../i18n/index.ts";
import { builtinThemes, findBuiltinTheme } from "../theme/catalog.ts";
import { useTheme } from "../theme/useTheme.ts";
import { Icon } from "../ui/Icon.tsx";
import { useSettings } from "./useSettings.ts";

/** The built-in themes and every user theme in the theme folder, each with a look at it. */
export function ThemePicker({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (theme: string) => void;
}) {
  const t = useT();
  const { appearance } = useSettings().settings;
  const { folder, themes } = useTheme();
  const name = useId();
  const list = useRef<HTMLDivElement>(null);
  const shown = appearance === "system" ? document.documentElement.dataset.appearance : appearance;
  const chosen = findBuiltinTheme(value)?.id ?? value;
  const cards = [
    ...builtinThemes.map(({ id, label, swatches }) => ({
      id,
      label,
      swatch: swatches[shown === "dark" ? "dark" : "light"],
    })),
    ...themes.map((id) => ({ id, label: id, swatch: null })),
  ];
  if (!cards.some(({ id }) => id === chosen))
    cards.push({ id: chosen, label: t("settings.theme.missing", { name: value }), swatch: null });

  // The list scrolls by itself, so start where the theme in use is.
  useLayoutEffect(() => {
    const card = list.current?.querySelector("input:checked")?.parentElement;
    if (card && list.current) list.current.scrollTop = card.offsetTop - card.offsetHeight;
  }, []);

  return (
    <div className="mint-row">
      <div id={name}>{label}</div>
      <div
        ref={list}
        role="radiogroup"
        aria-labelledby={name}
        className="mint-scroll relative mt-1.5 grid max-h-[214px] grid-cols-3 gap-1.5 overflow-y-auto p-1 sm:grid-cols-4"
      >
        {cards.map(({ id, label, swatch }) => (
          <label
            key={id}
            title={label}
            className="relative flex flex-col gap-1.5 rounded-(--mint-radius-s) border border-(--mint-line) bg-(--mint-bg) p-1.5 transition-colors duration-100 hover:border-(--mint-border) has-checked:border-(--mint-accent) has-checked:bg-(--mint-accent-soft) has-checked:ring-1 has-checked:ring-(--mint-accent)"
          >
            <input
              type="radio"
              name={name}
              aria-label={label}
              checked={id === chosen}
              onChange={() => onChange(id)}
              className="absolute inset-0 appearance-none rounded-(--mint-radius-s) focus-visible:outline-2 focus-visible:outline-(--mint-accent)"
            />
            {swatch ? <Swatch {...swatch} /> : <CustomSwatch />}
            <span className="flex items-center justify-between gap-1 px-0.5">
              <span className="truncate text-[11px] font-medium text-(--mint-fg)">{label}</span>
              {id === chosen && (
                <Icon name="check" size={11} className="shrink-0 text-(--mint-accent)" />
              )}
            </span>
          </label>
        ))}
      </div>
      {folder && (
        <p className="mint-hint truncate" title={folder}>
          {t("settings.theme.folder", { path: folder })}
        </p>
      )}
    </div>
  );
}

const frame = "flex h-8 w-full overflow-hidden rounded-[4px] border";

/** A window in the colors of a theme. */
function Swatch(colors: (typeof builtinThemes)[number]["swatches"]["light"]) {
  return (
    <span
      aria-hidden="true"
      className={frame}
      style={{ backgroundColor: colors.bg, borderColor: colors.border }}
    >
      <span
        className="h-full w-1/4 shrink-0 border-r"
        style={{ backgroundColor: colors.sidebarBg, borderColor: colors.border }}
      />
      <span className="flex flex-1 flex-col justify-center gap-1 px-1.5">
        <span className="h-1 w-3/4 rounded-full" style={{ backgroundColor: colors.accent }} />
        <span
          className="h-[3px] w-full rounded-full opacity-60"
          style={{ backgroundColor: colors.fg }}
        />
        <span
          className="h-[3px] w-2/3 rounded-full opacity-35"
          style={{ backgroundColor: colors.fg }}
        />
      </span>
    </span>
  );
}

/** A theme of the user's own: its colors are known only once it is in use. */
function CustomSwatch() {
  return (
    <span
      aria-hidden="true"
      className={`${frame} items-center justify-center border-dashed border-(--mint-border) font-mono text-[10px] text-(--mint-muted)`}
    >
      .css
    </span>
  );
}
