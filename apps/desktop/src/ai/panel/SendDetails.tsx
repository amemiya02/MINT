import { useT } from "../../i18n/index.ts";
import { Checkbox } from "../../ui/controls.tsx";
import { AgentAccessNotice } from "../AgentAccessNotice.tsx";
import { Disclosure } from "../Disclosure.tsx";
import { TaskContextChecklist } from "../TaskContext.tsx";
import { WritingCallPlan } from "../WritingCallLimit.tsx";
import { WritingPreferences } from "../WritingPreferences.tsx";
import { WritingToolPicker } from "../WritingTool.tsx";
import { writingRecipientReach } from "../writing-recipients.ts";
import type { Composer } from "./useComposer.ts";

/** One line that says what goes to whom, and opens to all of it. */
export function SendDetails({ composer }: { readonly composer: Composer }) {
  const t = useT();
  const { recipient, label, capacity, named, tool, currentDraft, scope } = composer;
  if (!recipient) return null;
  const files = composer.folder ? composer.targets.size : 0;
  const material = [
    ...(scope === "selection" ? [t("writing.sends.selection")] : []),
    ...(files
      ? [t(`writing.sends.files.${files === 1 ? "one" : "other"}`, { count: String(files) })]
      : []),
    ...(currentDraft ? [currentDraft.name] : []),
    ...named.entries.map(({ material }) => material.name),
    ...(composer.searchFolder ? [t("writing.sends.search")] : []),
    ...(tool.plan ? [tool.plan.tool.name] : []),
    ...(composer.hasHistory && composer.includeHistory ? [t("writing.sends.history")] : []),
    ...(composer.preferences.request ? [t("writing.sends.preferences")] : []),
  ];
  return (
    <Disclosure
      className="text-[12.5px]"
      needed={composer.detailsNeeded}
      title={label}
      summary={t(material.length ? "writing.sends" : "writing.sends.instruction", {
        material: material.join(" · "),
        recipient: writingRecipientReach(t, recipient),
      })}
    >
      <TaskContextChecklist
        named={named}
        recipient={label}
        selection={scope === "selection" ? composer.selection : undefined}
        draft={currentDraft}
        emptyDraft={composer.drafting}
        includeDraft={scope === "selection" ? composer.setIncludeDraft : undefined}
        handlingFull={capacity.method === "full"}
        folder={composer.searchable}
        searchEnabled={!!composer.searchFolder}
        onSearchChange={composer.allowSearch}
      />
      {capacity.controls}
      {recipient.kind === "agent" && <AgentAccessNotice access={recipient.access} compact />}
      {composer.hasHistory && (
        <Checkbox
          className="mint-hint"
          checked={composer.includeHistory}
          onChange={composer.setIncludeHistory}
          label={t("writing.includeHistory")}
        />
      )}
      {composer.plansCalls && capacity.plan && (
        <WritingCallPlan
          requests={capacity.plan.contexts.map((taskContext) => ({
            selectedText: capacity.plan?.selectedText,
            taskContext,
          }))}
          limit={composer.callLimit}
          toolEndpoint={tool.plan?.endpoint}
          folderFileCount={composer.folder ? composer.targets.size : undefined}
        />
      )}
      <WritingPreferences preferences={composer.preferences} correction={composer.correction} />
      <WritingToolPicker picker={tool} />
    </Disclosure>
  );
}
