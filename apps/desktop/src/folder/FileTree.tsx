import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { reasonOf } from "../errors.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import {
  baseName,
  isAbsolutePath,
  isDocumentPath,
  isValidName,
  isWithin,
  joinPath,
  parentPath,
  resolveFrom,
} from "../paths.ts";
import type { DirectoryEntry } from "../platform/platform.ts";
import { isComposing } from "../ui/composing.ts";
import { Icon } from "../ui/Icon.tsx";
import { IconButton } from "../ui/IconButton.tsx";
import { useBatches } from "../ui/useBatches.tsx";
import type { FolderTree, TreeRow } from "./file-tree.ts";
import { TrashDialog } from "./TrashDialog.tsx";

export interface FileTreeProps {
  /** The open folder. */
  readonly tree: FolderTree;
  /** The document shown in the editor, highlighted in the tree. */
  readonly activePath: string | null;
  /** The single way the sidebar opens a document. */
  readonly onOpenDocument: (path: string) => void;
  /** Move or rename a document or folder, offering to update the links that lead there. */
  readonly onMove: (entry: DirectoryEntry, to: string) => Promise<void>;
  /** A file other than a document was renamed. */
  readonly onRenamed: (from: string, to: string) => void;
  /** An entry was moved to the trash. */
  readonly onTrashed: (path: string) => void;
  readonly onError: (message: string) => void;
}

/** What the inline name field is for. */
type NameEdit =
  | { readonly kind: "create"; readonly type: DirectoryEntry["kind"]; readonly parent: string }
  | { readonly kind: "rename"; readonly move?: boolean; readonly entry: DirectoryEntry };

interface ContextMenu {
  readonly x: number;
  readonly y: number;
  /** `null` for the folder root (empty space in the tree). */
  readonly entry: DirectoryEntry | null;
}

interface MenuAction {
  readonly label: string;
  readonly run: () => void;
}

/** The file tree of the open folder, with create, rename and trash actions. */
export function FileTree(props: FileTreeProps) {
  const { tree, activePath, onOpenDocument, onRenamed, onTrashed, onError } = props;
  const t = useT();
  const { root } = tree;
  const rows = useSyncExternalStore(tree.subscribe, tree.getRows);
  const [edit, setEdit] = useState<NameEdit | null>(null);
  const [menu, setMenu] = useState<ContextMenu | null>(null);
  const [trashing, setTrashing] = useState<DirectoryEntry | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const { focused, visited, visit, focusRow, focusProps } = useRowFocus(
    treeRef,
    rows,
    activePath,
    edit !== null || menu !== null || trashing !== null,
  );
  const { limit, more } = useBatches(rows.length, { atLeast: visited ? focused + 1 : 0 });
  const tabStop = focused < limit ? focused : 0;

  async function startCreate(type: DirectoryEntry["kind"], parent: string) {
    if (parent !== root) await tree.expand(parent);
    setEdit({ kind: "create", type, parent });
  }

  function defaultName(target: NameEdit): string {
    if (target.kind === "rename") return target.entry.name;
    const stem = t(target.type === "file" ? "tree.untitledDocument" : "tree.untitledFolder");
    const ext = target.type === "file" ? ".md" : "";
    return tree.availableName(target.parent, stem, ext);
  }

  /** Make a change to the folder, or say why it failed. Resolves to whether it was made. */
  async function attempt(change: Promise<void>, failed: MessageKey, name: string) {
    try {
      await change;
      return true;
    } catch (e) {
      onError(t(failed, { name, reason: reasonOf(e) }));
      return false;
    }
  }

  async function commitName(target: NameEdit, typed: string) {
    setEdit(null);
    const name = typed.trim();
    if (name === "") return;
    if (target.kind === "create") return create(target.type, target.parent, name);
    const { entry } = target;
    if (name === entry.name) return;
    const document = entry.kind === "file" && isDocumentPath(entry.path);
    // A document may also move to another folder: its new name is a path from where it is.
    const to = document ? resolveFrom(entry.path, name) : joinPath(parentPath(entry.path), name);
    const valid = document
      ? !isAbsolutePath(name) &&
        isValidName(name.split(/[\\/]/).at(-1) ?? "") &&
        isWithin(to, root) &&
        to !== root
      : isValidName(name);
    if (!valid) return onError(t("error.invalidName", { name }));
    if (to === entry.path) return;
    focusRow(entry.path, to);
    if (document || entry.kind === "directory") return props.onMove(entry, to);
    if (await attempt(tree.rename(entry.path, to), "error.rename", name)) onRenamed(entry.path, to);
  }

  async function create(type: DirectoryEntry["kind"], parent: string, typed: string) {
    if (!isValidName(typed)) return onError(t("error.invalidName", { name: typed }));
    const name = type === "file" && !typed.includes(".") ? `${typed}.md` : typed;
    const path = joinPath(parent, name);
    if (!(await attempt(tree.create(path, type), "error.create", name))) return;
    focusRow(path);
    if (type === "file") onOpenDocument(path);
  }

  async function trash({ path, name }: DirectoryEntry) {
    if (await attempt(tree.trash(path), "error.trash", name)) onTrashed(path);
  }

  function activate(row: TreeRow) {
    const { entry } = row;
    if (entry.kind === "directory") {
      if (row.expanded) tree.collapse(entry.path);
      else void tree.expand(entry.path);
    } else if (isDocumentPath(entry.path)) {
      onOpenDocument(entry.path);
    }
  }

  function openMenu(event: MouseEvent, entry: DirectoryEntry | null) {
    event.preventDefault();
    event.stopPropagation();
    if (entry) visit(entry.path);
    setMenu({ x: event.clientX, y: event.clientY, entry });
  }

  function onRowKeyDown(event: KeyboardEvent<HTMLDivElement>, row: TreeRow) {
    const { entry, level, expanded } = row;
    const index = rows.indexOf(row);
    const directory = entry.kind === "directory";
    const go = (to: number) => {
      const target = rows[to];
      if (target) focusRow(target.entry.path);
    };
    switch (event.key) {
      case "Enter":
        activate(row);
        break;
      case "F2":
        setEdit({ kind: "rename", entry });
        break;
      case "Delete":
        setTrashing(entry);
        break;
      case "ArrowDown":
        go(index + 1);
        break;
      case "ArrowUp":
        go(index - 1);
        break;
      case "ArrowRight":
        if (directory && !expanded) void tree.expand(entry.path);
        else if ((rows[index + 1]?.level ?? 0) > level) go(index + 1);
        break;
      case "ArrowLeft":
        if (expanded) tree.collapse(entry.path);
        else go(rows.findLastIndex((other, i) => i < index && other.level < level));
        break;
      case "ContextMenu": {
        const box = event.currentTarget.getBoundingClientRect();
        setMenu({ x: box.left + 16, y: box.bottom, entry });
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  }

  const rowEvents = useRef<RowEvents>({ activate, openMenu, onKeyDown: onRowKeyDown });
  rowEvents.current = { activate, openMenu, onKeyDown: onRowKeyDown };

  const nameField = (target: NameEdit, level: number) => (
    <div key="name-field" className="py-px pr-1" style={{ paddingLeft: `${level * 12}px` }}>
      <NameField
        initial={defaultName(target)}
        label={t(target.kind === "rename" && target.move ? "move.path" : "tree.name")}
        onCommit={(value) => void commitName(target, value)}
        onCancel={() => setEdit(null)}
      />
    </div>
  );

  const items: ReactNode[] = [];
  if (edit?.kind === "create" && edit.parent === root) items.push(nameField(edit, 1));
  rows.slice(0, limit).forEach((row, index) => {
    const { entry } = row;
    if (edit?.kind === "rename" && edit.entry.path === entry.path) {
      items.push(nameField(edit, row.level));
      return;
    }
    items.push(
      <TreeItem
        key={entry.path}
        row={row}
        active={entry.path === activePath}
        tabStop={index === tabStop}
        events={rowEvents}
      />,
    );
    if (edit?.kind === "create" && edit.parent === entry.path && row.expanded) {
      items.push(nameField(edit, row.level + 1));
    }
  });

  const target = menu?.entry ?? null;
  const parent =
    target === null ? root : target.kind === "directory" ? target.path : parentPath(target.path);
  const actions: MenuAction[] = [
    { label: t("tree.newDocument"), run: () => void startCreate("file", parent) },
    { label: t("tree.newFolder"), run: () => void startCreate("directory", parent) },
  ];
  if (target) {
    actions.push({
      label: t("tree.rename"),
      run: () => setEdit({ kind: "rename", entry: target }),
    });
    if (target.kind === "file" && isDocumentPath(target.path))
      actions.push({
        label: t("move.to"),
        run: () => setEdit({ kind: "rename", entry: target, move: true }),
      });
    actions.push({ label: t("tree.trash"), run: () => setTrashing(target) });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" {...focusProps}>
      <div className="flex h-8 shrink-0 items-center gap-0.5 pr-1 pl-3">
        <span className="flex-1 truncate text-[13px] font-medium" title={root}>
          {baseName(root)}
        </span>
        <IconButton
          label={t("tree.newDocument")}
          className="size-6"
          onClick={() => void startCreate("file", root)}
        >
          <Icon name="filePlus" size={16} />
        </IconButton>
        <IconButton
          label={t("tree.newFolder")}
          className="size-6"
          onClick={() => void startCreate("directory", root)}
        >
          <Icon name="folderPlus" size={16} />
        </IconButton>
      </div>
      <div
        ref={treeRef}
        role="tree"
        aria-label={baseName(root)}
        className="mint-scroll min-h-0 flex-1 overflow-auto px-1 pb-1"
        onContextMenu={(e) => openMenu(e, null)}
      >
        {items}
        {more}
      </div>
      {menu && <EntryMenu menu={menu} onClose={() => setMenu(null)} actions={actions} />}
      {trashing && (
        <TrashDialog
          entry={trashing}
          onConfirm={() => void trash(trashing)}
          onClose={() => setTrashing(null)}
        />
      )}
    </div>
  );
}

interface RowEvents {
  activate(row: TreeRow): void;
  openMenu(event: MouseEvent, entry: DirectoryEntry): void;
  onKeyDown(event: KeyboardEvent<HTMLDivElement>, row: TreeRow): void;
}

/** One entry. Moving through the tree renders only the rows that gain or lose the tab stop. */
const TreeItem = memo(function TreeItem({
  row,
  active,
  tabStop,
  events,
}: {
  readonly row: TreeRow;
  readonly active: boolean;
  readonly tabStop: boolean;
  readonly events: RefObject<RowEvents>;
}) {
  const { entry, level, expanded } = row;
  const directory = entry.kind === "directory";
  const disabled = !directory && !isDocumentPath(entry.path);
  return (
    <div
      role="treeitem"
      aria-label={entry.name}
      aria-level={level}
      aria-expanded={directory ? expanded : undefined}
      aria-selected={active}
      aria-disabled={disabled || undefined}
      tabIndex={tabStop ? 0 : -1}
      title={entry.path}
      onClick={() => events.current.activate(row)}
      onContextMenu={(e) => events.current.openMenu(e, entry)}
      onKeyDown={(e) => events.current.onKeyDown(e, row)}
      className={[
        "mint-list-item cursor-default gap-1 py-0 select-none",
        active ? "font-medium" : "",
        disabled ? "text-(--mint-muted) opacity-70" : "",
      ].join(" ")}
      style={{ paddingLeft: `${level * 12 - 8}px` }}
    >
      <span className="flex w-3 shrink-0 justify-center text-(--mint-muted)">
        {directory && <Icon name={expanded ? "chevronDown" : "chevronRight"} size={12} />}
      </span>
      <Icon
        name={directory ? "folder" : "file"}
        size={14}
        className={`shrink-0 ${active ? "text-(--mint-accent)" : "text-(--mint-muted)"}`}
      />
      <span className="truncate">{entry.name}</span>
    </div>
  );
});

/**
 * Keep the keyboard's place in the tree: one row is reached with Tab, and the focus comes back to
 * it (or to the row now in its place) when what had the focus goes away: the name field, the
 * menu, or a row that was renamed or moved to the trash.
 */
function useRowFocus(
  treeRef: RefObject<HTMLDivElement | null>,
  rows: readonly TreeRow[],
  activePath: string | null,
  busy: boolean,
) {
  const [row, setRow] = useState<{ path: string; renamed?: string } | null>(null);
  /** Whether the focus is in the tree, counting an element that is gone by now. */
  const inside = useRef(false);
  const wanted = useRef(false);
  const lastIndex = useRef(0);

  const indexOf = (path: string | null | undefined) =>
    path ? rows.findIndex(({ entry }) => entry.path === path) : -1;
  const found = [row?.path, row?.renamed, row ? null : activePath].map(indexOf);
  const focused =
    found.find((index) => index >= 0) ?? Math.max(0, Math.min(lastIndex.current, rows.length - 1));

  useLayoutEffect(() => {
    lastIndex.current = focused;
  }, [focused]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: any change of the rows can take the focus away.
  useEffect(() => {
    if (busy) return;
    const lost = document.activeElement === document.body;
    const restore = inside.current && (wanted.current || lost);
    wanted.current = false;
    if (!restore) return;
    treeRef.current?.querySelector<HTMLElement>("[role=treeitem][tabindex='0']")?.focus();
  }, [treeRef, rows, row, focused, busy]);

  return {
    /** Index of the row that Tab reaches. */
    focused,
    /** Whether the user has been to a row, rather than the active document's being offered. */
    visited: row !== null,
    /** Make a row the one that Tab reaches. */
    visit: (path: string) => setRow({ path }),
    /** Focus a row, which a rename under way gives the path `renamed`. */
    focusRow(path: string, renamed?: string) {
      wanted.current = true;
      setRow({ path, renamed });
    },
    focusProps: {
      onFocus(event: FocusEvent) {
        inside.current = true;
        const item = (event.target as HTMLElement).closest<HTMLElement>("[role=treeitem]");
        const path = item?.title;
        if (path && path !== row?.path && path !== row?.renamed) setRow({ path });
      },
      onBlur(event: FocusEvent) {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node))
          inside.current = false;
      },
    },
  };
}

/** Inline field for naming a new entry or renaming one. Enter or blur commits; Escape cancels. */
function NameField(props: {
  readonly initial: string;
  readonly label: string;
  readonly onCommit: (value: string) => void;
  readonly onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [initial] = useState(props.initial);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    // Select the name without its extension, as file managers do.
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) props.onCommit(input.current?.value ?? "");
    else props.onCancel();
  };

  return (
    <input
      ref={input}
      aria-label={props.label}
      defaultValue={initial}
      spellCheck={false}
      onKeyDown={(e) => {
        if (isComposing(e)) return;
        // Keep the key from reaching the editor that may open next.
        if (e.key === "Enter" || e.key === "Escape") e.preventDefault();
        if (e.key === "Enter") finish(true);
        else if (e.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
      className="mint-field min-h-6 w-full px-1.5 py-0"
    />
  );
}

function EntryMenu(props: {
  readonly menu: ContextMenu;
  readonly actions: readonly MenuAction[];
  readonly onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { menu, onClose } = props;

  // Near an edge of the window, open towards the middle.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(0, Math.min(menu.x, window.innerWidth - width - 4))}px`;
    element.style.top = `${Math.max(0, Math.min(menu.y, window.innerHeight - height - 4))}px`;
  }, [menu]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape" || event.key === "Tab") onClose();
    else if (event.key === "ArrowDown") items[(index + 1) % items.length]?.focus();
    else if (event.key === "ArrowUp") items[(index - 1 + items.length) % items.length]?.focus();
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="mint-popover fixed z-10 flex min-w-40 flex-col p-1"
    >
      {props.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            onClose();
            action.run();
          }}
          className="mint-list-item focus:bg-(--mint-hover) focus-visible:outline-none"
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
