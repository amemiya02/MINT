import { useT } from "../i18n/index.ts";
import { Button, ErrorNotice } from "../ui/controls.tsx";

/** Without a connection there is one thing to do: set one up. */
export function ConnectionSetup({
  loadFailed,
  onSettings,
}: {
  readonly loadFailed: boolean;
  readonly onSettings: () => void;
}) {
  const t = useT();
  return (
    <div className="mint-panel space-y-2">
      {loadFailed && <ErrorNotice message="writing.connectionsFailed" />}
      <p>{t("writing.setup")}</p>
      <Button icon="plug" className="mint-btn-primary" onClick={onSettings}>
        {t("writing.setup.open")}
      </Button>
    </div>
  );
}
