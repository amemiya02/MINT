import { type ReactNode, type RefObject, useEffect } from "react";
import { useT } from "../../i18n/index.ts";
import { relativePath } from "../../paths.ts";
import { isComposing } from "../../ui/composing.ts";
import { Button, Checkbox, ErrorNotice, TextArea } from "../../ui/controls.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { ConnectionSetup } from "../ConnectionSetup.tsx";
import { isFolderDocumentPath } from "../folder-changes.ts";
import { MessageField } from "../MessageField.tsx";
import { useStore } from "../observable.ts";
import { RecipientOptions } from "../RecipientOptions.tsx";
import { ExportWritingSkillButton, WritingSkillChoices } from "../SavedWritingSkills.tsx";
import type { WritingScope } from "../session/writing-request.ts";
import { isBusy } from "../session/writing-session.ts";
import { MaterialPicker, materialDropHandlers } from "../TaskContext.tsx";
import { WritingSkillPlan } from "../WritingSkillPlan.tsx";
import { type WritingAction, writingActions } from "../writing-skills.ts";
import { SendDetails } from "./SendDetails.tsx";
import { WriteTargets } from "./SentMaterial.tsx";
import { useSession } from "./session-context.ts";
import type { Composer } from "./useComposer.ts";

const documentScopes = ["selection", "document", "instruction"] as const;

interface ComposerFormProps {
  readonly composer: Composer;
  readonly inSidebar?: boolean;
  readonly disabled?: boolean;
  readonly input?: RefObject<HTMLTextAreaElement | null>;
}

export function ComposerForm({
  onSend,
  ...props
}: ComposerFormProps & { readonly onSend: () => void }) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (props.composer.canSend && !props.disabled) onSend();
      }}
      className={props.inSidebar ? "mt-auto" : undefined}
    >
      <ComposerFields {...props} />
    </form>
  );
}

/** Write a message: the instruction first, then one line about what goes with it. */
export function ComposerFields(props: ComposerFormProps) {
  const { composer, inSidebar, input } = props;
  const t = useT();
  const { session, connections, onSettings } = useSession();
  const busy = useStore(session, isBusy);
  const { title, temporary } = useStore(session, (state) => state);
  const { label, action, scope, skill, tool, drafting, trial } = composer;
  const needsSetup = !connections.loading && !connections.recipients.length;
  useEffect(() => {
    if (!needsSetup) return;
    // The author came to write: continue there once a connection is set up.
    return () => input?.current?.focus();
  }, [needsSetup, input]);
  if (needsSetup)
    return <ConnectionSetup loadFailed={connections.loadFailed} onSettings={onSettings} />;

  const send = drafting
    ? t("draft.generate")
    : label
      ? t("writing.sendAuthorized", {
          action: t(`writing.${action}`),
          scope: t(`writing.scope.${scope}`),
          recipient: label,
        })
      : t("writing.send");
  const trialSend = trial ? t("writing.skill.trial", { send }) : send;
  // The visible button says "Send"; its full name spells out what goes where.
  const fullLabel = tool.plan?.exact
    ? t("mcp.send", { send: trialSend, effect: t(`mcp.effect.${tool.plan.effect}`) })
    : trialSend;

  return (
    <fieldset
      disabled={busy || props.disabled}
      {...materialDropHandlers(composer.named)}
      className="group/composer flex min-w-0 flex-col gap-2"
    >
      <Instruction composer={composer} inSidebar={inSidebar} input={input} />
      {skill.id && !trial && (
        <WritingSkillPlan
          builtin={skill.builtin}
          custom={skill.custom}
          folder={composer.skillFolder}
          action={action}
          preference={composer.skillAction}
        >
          {skill.custom && <ExportWritingSkillButton skill={skill.custom} />}
        </WritingSkillPlan>
      )}
      {composer.unavailable && !connections.loading && (
        <p role="alert" className="mint-notice mint-notice-warn">
          {t("draft.connectionUnavailable")}
        </p>
      )}
      {connections.loadFailed && <ErrorNotice message="writing.connectionsFailed" />}
      {composer.missingSelection && <ErrorNotice message="writing.missingScope" />}
      <FolderTargets composer={composer} />
      <SendDetails composer={composer} />
      <MaterialPicker named={composer.named} vision={composer.vision} />
      {composer.savedSkills.failed && <ErrorNotice message="writing.skill.loadFailed" />}
      {/* Pinned to the bottom of the panel, as added material can be long. Below a conversation
          only while the author writes: a button on its own would cover the last reply. */}
      <div
        className={`-bottom-3 z-10 -mx-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-(--mint-line) px-3 pt-2 pb-3 ${
          inSidebar ? "group-focus-within/composer:sticky" : "sticky"
        } ${inSidebar || drafting ? "bg-(--mint-bg)" : "bg-(--mint-raised)"}`}
      >
        <Button
          type="submit"
          aria-label={fullLabel}
          title={fullLabel}
          className="mint-btn-primary min-w-0 shrink"
          disabled={!composer.canSend}
        >
          <Icon name="arrowUp" size={14} className="shrink-0" />
          {t(drafting ? "draft.generate" : trial ? "writing.skill.trialShort" : "writing.send")}
        </Button>
        {/* Offered until the first message: afterwards the task is either saved or temporary. */}
        {!title && (
          <label className="flex items-center gap-2 text-[12.5px]">
            <input
              type="checkbox"
              className="mint-switch"
              checked={temporary}
              onChange={(event) => session.setTemporary(event.target.checked)}
            />
            {t("writing.temporary.label")}
          </label>
        )}
        <Button className="mint-btn-ghost mint-btn-sm ms-auto" onClick={onSettings}>
          {t("writing.manage")}
        </Button>
      </div>
    </fieldset>
  );
}

function Instruction({
  composer,
  inSidebar,
  input,
}: Pick<ComposerFormProps, "composer" | "inSidebar" | "input">) {
  const t = useT();
  const { session, connections } = useSession();
  const { instruction, skill, action, scope, recipient, label, drafting, trial } = composer;
  const scopes = session.origin.folder ? (["folder"] as const) : documentScopes;
  const listing = instruction.trim() === "/";

  function choose(id: string) {
    composer.changeInstruction(`/${id} `);
    input?.current?.focus();
  }

  return (
    <div className="mint-composer">
      {!trial && (
        <MessageField
          ref={input}
          aria-label={t(drafting ? "draft.instruction" : "agent.instruction")}
          placeholder={t(
            drafting && !composer.savedSkills.skills.length
              ? "draft.placeholder"
              : "writing.skill.placeholder",
          )}
          value={instruction}
          onChange={(event) => composer.changeInstruction(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || isComposing(event)) return;
            const only = skill.suggestions?.length === 1 && skill.suggestions[0];
            if (!only) return;
            event.preventDefault();
            choose(only);
          }}
        />
      )}
      {!trial && (skill.suggestions?.length || listing) && (
        <div className="border-y border-(--mint-line) px-2 py-2">
          <WritingSkillChoices
            skills={composer.savedSkills.skills}
            suggestions={skill.suggestions ?? []}
            onChoose={choose}
            showImport={listing && !drafting}
          />
        </div>
      )}
      <div className="mint-composer-bar">
        {drafting ? (
          <p className="mint-hint px-2">{t("draft.scope")}</p>
        ) : (
          <>
            <BarSelect
              label={t("writing.action")}
              value={action}
              onChange={(value) => composer.changeAction(value as WritingAction)}
            >
              {writingActions.map((id) => (
                <option key={id} value={id} disabled={!composer.canEdit && id !== "comment"}>
                  {t(`writing.${id}`)}
                </option>
              ))}
            </BarSelect>
            <BarSelect
              label={t("writing.scope")}
              value={scope}
              onChange={(value) => composer.changeScope(value as WritingScope)}
            >
              {scopes.map((id) => (
                <option key={id} value={id} disabled={id === "selection" && !composer.selection}>
                  {t(`writing.scope.${id}`)}
                </option>
              ))}
            </BarSelect>
          </>
        )}
        <BarSelect
          wide
          label={t(
            drafting
              ? "draft.connection"
              : inSidebar && composer.hasHistory
                ? "writing.compare.nextRecipient"
                : "writing.recipient",
          )}
          title={label}
          value={recipient?.id ?? ""}
          onChange={composer.changeRecipient}
        >
          <RecipientOptions
            recipients={connections.recipients}
            missing={!recipient && { ...connections, unavailable: composer.unavailable }}
          />
        </BarSelect>
      </div>
    </div>
  );
}

/** A choice in the bar under the instruction. Its value says enough, so its name is hidden. */
function BarSelect({
  label,
  title,
  wide,
  value,
  onChange,
  children,
}: {
  readonly label: string;
  readonly title?: string;
  readonly wide?: boolean;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly children: ReactNode;
}) {
  return (
    <label className={`relative min-w-0 ${wide ? "flex-1 basis-32" : ""}`}>
      <span className="sr-only">{label}</span>
      <select
        className={`mint-composer-select ${wide ? "w-full" : ""}`}
        title={title}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </label>
  );
}

/** The files a folder task reads and, when it applies directly, the files it may write. */
function FolderTargets({ composer }: { readonly composer: Composer }) {
  const t = useT();
  const { folder, folderPaths, targets, writesFolder } = composer;
  if (!folder || !composer.recipient) return null;
  return (
    <>
      <fieldset className="mint-fieldset space-y-1">
        <legend>{t("writing.folder.include")}</legend>
        <p className="mint-hint">
          {t(writesFolder ? "writing.folder.copyBatchDetails" : "writing.folder.copyDetails")}
        </p>
        <div className="mint-scroll max-h-40 overflow-auto">
          {folderPaths
            ?.filter((path) => isFolderDocumentPath(relativePath(folder, path)))
            .map((path) => (
              <Checkbox
                key={path}
                className="py-0.5 text-[12.5px] wrap-anywhere"
                checked={targets.has(path)}
                onChange={(checked) => {
                  const next = new Set(targets);
                  if (checked) next.add(path);
                  else next.delete(path);
                  composer.setTargets(next);
                }}
                label={relativePath(folder, path)}
              />
            ))}
        </div>
        {composer.folderFailed && <ErrorNotice message="writing.folderRead" />}
      </fieldset>
      {writesFolder && (
        <fieldset className="mint-fieldset space-y-1.5">
          <TextArea
            label={t("writing.folder.writeTargets")}
            rows={3}
            value={composer.writeTargetText}
            onChange={composer.setWriteTargetText}
          />
          <p className="mint-hint">{t("writing.folder.writeDetails")}</p>
          {composer.invalidWriteTargets && <ErrorNotice message="writing.folder.invalidTargets" />}
          <WriteTargets targets={composer.writeTargets} />
        </fieldset>
      )}
    </>
  );
}
