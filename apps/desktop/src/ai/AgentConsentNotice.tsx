import { useT } from "../i18n/index.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { ConsentQuestion } from "./session/writing-run.ts";
import { AppliedWritingPreferences } from "./WritingPreferences.tsx";

const focus = (button: HTMLButtonElement | null) => button?.focus();

/** Asks before an agent starts for the first time, or with more permissions than before. */
export function AgentConsentNotice({ pending }: { readonly pending: ConsentQuestion }) {
  const t = useT();
  const { path, access, expands, preferences } = pending;
  return (
    <fieldset className="mint-fieldset flex flex-col gap-2 bg-(--mint-notice-bg) text-(--mint-notice-fg)">
      <legend className="flex items-center gap-1.5 text-[13px] font-medium text-(--mint-notice-fg)">
        <Icon name="shield" size={15} className="shrink-0" />
        {t(expands ? "agent.expand" : "agent.allow")}
      </legend>
      <p className="text-[12.5px] leading-normal wrap-anywhere">
        {t("agent.consent", { path, access: t(`agent.${access}`) })}
      </p>
      {preferences && <AppliedWritingPreferences preferences={preferences} />}
      <div className="mt-1 flex flex-wrap gap-2">
        {/* The safe answer has the focus, so Enter alone never grants access. */}
        <Button ref={focus} onClick={() => pending.decide(false)}>
          {t("agent.decline")}
        </Button>
        <Button className="mint-btn-primary" onClick={() => pending.decide(true)}>
          {t("agent.allowSend")}
        </Button>
      </div>
    </fieldset>
  );
}
