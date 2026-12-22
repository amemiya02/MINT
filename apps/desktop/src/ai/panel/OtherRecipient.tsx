import { type ReactNode, useState } from "react";
import { useT } from "../../i18n/index.ts";
import { Button, ErrorNotice, Select } from "../../ui/controls.tsx";
import { AgentAccessNotice } from "../AgentAccessNotice.tsx";
import { useModelVision, VisionControl } from "../ModelVision.tsx";
import { RecipientOptions } from "../RecipientOptions.tsx";
import { AppliedWritingPreferences } from "../WritingPreferences.tsx";
import { type WritingRecipient, writingRecipientLabel } from "../writing-recipients.ts";
import { hasTaskImages, type WritingRequest } from "../writing-sender.ts";
import { SentContext, SentText, WriteTargets } from "./SentMaterial.tsx";

/** Choose another connection for requests that were already approved, and see what it will receive. */
export function OtherRecipient({
  options,
  requests,
  searchFolder,
  disabled,
  sendLabel,
  children,
  onSend,
}: {
  readonly options: readonly WritingRecipient[];
  readonly requests: readonly WritingRequest[];
  readonly searchFolder?: string;
  readonly disabled?: boolean;
  readonly sendLabel: (recipient: string) => string;
  /** Extra detail about the chosen connection, such as how many calls it will take. */
  readonly children?: ReactNode;
  readonly onSend: (recipient: WritingRecipient, label: string) => void;
}) {
  const t = useT();
  const visionFor = useModelVision();
  const [chosenId, setChosenId] = useState("");
  const { folderWriteTargets, preferences, selectedText } = requests[0] ?? {};
  const chosen = options.find(({ id }) => id === chosenId);
  const label = chosen ? writingRecipientLabel(t, chosen) : "";
  const hasImages = hasTaskImages(...requests.map(({ taskContext }) => taskContext));
  const vision = hasImages ? visionFor(chosen) : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Select
        label={t("writing.task.retryConnection")}
        value={chosen?.id ?? ""}
        title={label}
        onChange={setChosenId}
        none={t("writing.chooseRecipient")}
      >
        <RecipientOptions recipients={options} />
      </Select>
      {chosen && (
        <>
          {children}
          {chosen.kind === "agent" && <AgentAccessNotice access={chosen.access} compact />}
          <WriteTargets targets={folderWriteTargets} />
          {preferences && <AppliedWritingPreferences preferences={preferences} />}
          {selectedText !== undefined && (
            <SentText summary={t("writing.scope.selection")}>{selectedText}</SentText>
          )}
          {requests.map((request, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: The requests are in send order.
            <div key={index} className="space-y-1">
              {requests.length > 1 && (
                <p className="mint-label">
                  {t("materials.capacity.batchNumber", {
                    number: String(index + 1),
                    count: String(requests.length),
                  })}
                </p>
              )}
              <SentContext request={request} searchFolder={searchFolder} />
              <SentText summary={t("writing.compare.instructions")}>{request.instruction}</SentText>
              {!!request.history?.length && (
                <SentText summary={t("writing.compare.history")}>
                  {request.history.map(({ instruction, reply }, position) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: The messages are in send order.
                    <div key={position} className="pb-1">
                      <p className="font-medium">{instruction}</p>
                      <p>{reply}</p>
                    </div>
                  ))}
                </SentText>
              )}
            </div>
          ))}
          {vision && <VisionControl check={vision} />}
          {hasImages && !vision && <ErrorNotice message="materials.visionRequired" />}
          <Button
            className="mint-btn-wrap min-w-0 self-start"
            disabled={disabled || (hasImages && !vision?.verified)}
            onClick={() => onSend(chosen, label)}
          >
            {sendLabel(label)}
          </Button>
        </>
      )}
    </div>
  );
}
