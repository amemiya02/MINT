import { useT } from "../i18n/index.ts";
import { IconButton } from "./IconButton.tsx";

/** How a search pattern matches text. */
export interface Matching {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly regexp: boolean;
}

export const plainMatching: Matching = { caseSensitive: false, wholeWord: false, regexp: false };

/** The toggles beside a search field. */
export function MatchOptions({
  value,
  onChange,
}: {
  readonly value: Matching;
  readonly onChange: (value: Matching) => void;
}) {
  const t = useT();
  const options = [
    { key: "caseSensitive", label: t("find.caseSensitive"), mark: "Aa" },
    {
      key: "wholeWord",
      label: t("find.wholeWord"),
      mark: <span className="underline decoration-dotted underline-offset-2">ab</span>,
    },
    { key: "regexp", label: t("find.regexp"), mark: ".*" },
  ] as const;
  return (
    <div className="flex items-center gap-0.5">
      {options.map(({ key, label, mark }) => (
        <IconButton
          key={key}
          label={label}
          pressed={value[key]}
          className="font-mono text-xs"
          onClick={() => onChange({ ...value, [key]: !value[key] })}
        >
          {mark}
        </IconButton>
      ))}
    </div>
  );
}
