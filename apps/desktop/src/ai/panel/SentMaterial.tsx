import type { ReactNode } from "react";
import { useT } from "../../i18n/index.ts";
import { Icon } from "../../ui/Icon.tsx";
import { MaterialDisclosureList } from "../MaterialDisclosureList.tsx";
import { useStore } from "../observable.ts";
import type { Attempt } from "../session/attempt.ts";
import { sentContext } from "../session/writing-run.ts";
import { requestMaterials, type WritingRequest } from "../writing-sender.ts";
import { useSession } from "./session-context.ts";

export const quotedText =
  "mint-scroll overflow-auto whitespace-pre-wrap wrap-anywhere [font-family:inherit]";

/** The material one message carried, by name, with its text one click away. */
export function SentContext({
  request,
  searchFolder,
}: {
  readonly request: Pick<WritingRequest, "taskContext" | "folderDocuments">;
  readonly searchFolder?: string;
}) {
  const t = useT();
  const { taskContext, folderDocuments } = request;
  if (!taskContext && !folderDocuments?.length) return null;
  return (
    <fieldset className="mint-hint min-w-0">
      <legend className="mint-label p-0">{t("writing.tasks.sentContext")}</legend>
      {taskContext?.folderSearch && (
        <p className="wrap-anywhere">
          {t("writing.tasks.searchedFolder", { folder: searchFolder ?? "" })}
        </p>
      )}
      <MaterialDisclosureList
        materials={requestMaterials(request)}
        className="mint-disclosure wrap-anywhere"
      />
      {taskContext?.materialDecisions?.map(
        ({ name, outcome }) =>
          outcome === "skipped" && <p key={name}>{t("writing.tasks.skippedMaterial", { name })}</p>,
      )}
    </fieldset>
  );
}

/** What an attempt sent, including the material the author allowed on the way. */
export function AttemptMaterials({ attempt }: { readonly attempt: Attempt }) {
  const t = useT();
  const approved = useStore(useSession().session.run, (state) => state.approved);
  const { request, replay, searchFolder } = attempt.task;
  const { selectedText } = request;
  const materials = [
    ...(selectedText === undefined
      ? []
      : [{ name: t("writing.scope.selection"), text: selectedText }]),
    ...requestMaterials(replay ? { ...request, taskContext: sentContext(replay) } : request),
    ...(replay ? [] : approved),
  ];
  if (!materials.length && !searchFolder) return null;
  return (
    <details
      aria-label={t("writing.task.materials")}
      className="mint-disclosure open:space-y-1 text-xs wrap-anywhere"
    >
      <summary>{t("writing.task.materials")}</summary>
      {searchFolder && (
        <p className="mint-hint flex items-start gap-1.5">
          <Icon name="folder" size={13} className="mt-0.5 shrink-0" />
          {searchFolder}
        </p>
      )}
      <MaterialDisclosureList materials={materials} className="mint-disclosure ms-3" />
    </details>
  );
}

/** Other text of a message, one click away. */
export function SentText({
  summary,
  children,
}: {
  readonly summary: string;
  readonly children: ReactNode;
}) {
  return (
    <details className="mint-disclosure mint-hint">
      <summary>{summary}</summary>
      <div className={`max-h-32 ps-3.5 ${quotedText}`}>{children}</div>
    </details>
  );
}

/** The files a folder task may change without asking again. */
export function WriteTargets({ targets }: { readonly targets?: readonly string[] }) {
  const t = useT();
  if (!targets?.length) return null;
  return (
    <ul aria-label={t("writing.folder.authorizedFiles")} className="mint-hint list-disc ps-5">
      {targets.map((path) => (
        <li key={path} className="wrap-anywhere">
          {path}
        </li>
      ))}
    </ul>
  );
}
