import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { useModalDialog } from "../window/useModalDialog.ts";
import { isComposing } from "./composing.ts";
import { Icon } from "./Icon.tsx";

export interface FuzzyPickerOptionAttrs {
  readonly "data-path"?: string;
  readonly "data-command"?: string;
  readonly "aria-keyshortcuts"?: string;
}

export interface FuzzyPickerDialogProps<T> {
  readonly title: string;
  readonly placeholder: string;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly results: readonly T[];
  readonly ready?: boolean;
  readonly emptyMessage: string;
  readonly getKey: (item: T) => string;
  readonly getOptionAttrs?: (item: T) => FuzzyPickerOptionAttrs;
  readonly renderItem: (item: T) => ReactNode;
  readonly onSelect: (item: T) => void;
  readonly onClose: () => void;
}

/** Highlight matched character indices in `text.slice(from, to)`. */
export function highlightFuzzyMatch(
  text: string,
  positions: readonly number[],
  from = 0,
  to = text.length,
): ReactNode[] {
  const matched = new Set(positions);
  const out: ReactNode[] = [];
  for (let at = from; at < to; at++) {
    const char = text.charAt(at);
    out.push(
      matched.has(at) ? (
        <b key={at} className="font-semibold text-(--mint-accent)">
          {char}
        </b>
      ) : (
        char
      ),
    );
  }
  return out;
}

/** Shared fuzzy-search modal dialog used by Quick Open and Command Palette. */
export function FuzzyPickerDialog<T>({
  title,
  placeholder,
  query,
  onQueryChange,
  results,
  ready = true,
  emptyMessage,
  getKey,
  getOptionAttrs,
  renderItem,
  onSelect,
  onClose,
}: FuzzyPickerDialogProps<T>) {
  const { close, props: dialogProps } = useModalDialog(onClose);
  const listId = useId();
  const [selected, setSelected] = useState(0);
  const current = Math.min(selected, results.length - 1);

  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, current]);

  function choose(item: T | undefined) {
    if (!item) return;
    close();
    onSelect(item);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) return;
    const move = (delta: number) => {
      event.preventDefault();
      setSelected((current + delta + results.length) % results.length);
    };
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "Enter" && !isComposing(event)) {
      event.preventDefault();
      choose(results[current]);
    }
  }

  return (
    <dialog
      {...dialogProps}
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="mint-dialog mint-dialog-instant mx-auto mt-[12vh] w-[min(37rem,calc(100%-2rem))] overflow-hidden p-0"
    >
      <div className="relative border-b border-(--mint-line)">
        <Icon
          name="search"
          size={15}
          className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-(--mint-muted)"
        />
        <input
          role="combobox"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={results.length > 0 ? `${listId}-${current}` : undefined}
          aria-label={title}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoComplete="off"
          className="h-12 w-full bg-transparent ps-11 pe-4 text-[14px] outline-none placeholder:text-(--mint-muted)"
        />
      </div>
      <div
        id={listId}
        role="listbox"
        className="mint-scroll max-h-[50vh] overflow-y-auto py-1.5 empty:py-0"
      >
        {results.map((item, index) => (
          <div
            key={getKey(item)}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === current}
            {...getOptionAttrs?.(item)}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => index !== current && setSelected(index)}
            tabIndex={-1}
            onClick={() => choose(item)}
            onKeyDown={(event) => event.key === "Enter" && choose(item)}
            className="mint-option aria-selected:before:absolute aria-selected:before:top-1.5 aria-selected:before:bottom-1.5 aria-selected:before:left-0 aria-selected:before:w-[2.5px] aria-selected:before:rounded-full aria-selected:before:bg-(--mint-accent)"
          >
            {renderItem(item)}
          </div>
        ))}
      </div>
      {ready && results.length === 0 && (
        <p className="mint-hint px-4 py-4 text-center">{emptyMessage}</p>
      )}
      {results.length > 0 && (
        <div
          aria-hidden="true"
          className="flex items-center justify-end gap-2.5 border-t border-(--mint-line) bg-(--mint-surface) px-3.5 py-1.5 text-[11px] text-(--mint-muted)"
        >
          <span className="inline-flex items-center gap-1">
            <kbd className="mint-kbd">↑↓</kbd>
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="mint-kbd">↵</kbd>
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="mint-kbd">esc</kbd>
          </span>
        </div>
      )}
    </dialog>
  );
}
