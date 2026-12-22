import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { ErrorNotice } from "../ui/controls.tsx";
import { ConnectionSection } from "./ConnectionSection.tsx";
import { ModelTrial } from "./ModelTrial.tsx";
import type { SavedModelConnection } from "./model.ts";
import { useLoaded } from "./useLoaded.ts";

export function useModelConnections() {
  const platform = usePlatform();
  const { value, failed } = useLoaded(() => platform.listModelConnections(), [platform]);
  const [changed, setChanged] = useState<readonly SavedModelConnection[]>();
  const connections = changed ?? value ?? (failed ? [] : null);
  return {
    connections,
    loadFailed: failed,
    add: (saved: SavedModelConnection) => setChanged([...(connections ?? []), saved]),
    remove: (id: string) => setChanged(connections?.filter((item) => item.id !== id)),
  };
}

export function ModelConnections({
  models: { connections, loadFailed, add, remove },
}: {
  readonly models: ReturnType<typeof useModelConnections>;
}) {
  const t = useT();
  return (
    <ConnectionSection title={t("models.title")} icon="plug">
      {loadFailed && <ErrorNotice message="models.error.connections" className="mb-3" />}
      {connections && <ModelTrial onSaved={add} />}
      {connections?.map((connection) => (
        <section
          key={connection.id}
          aria-label={connection.name}
          className="mt-3.5 flex flex-col gap-2.5 border-t border-(--mint-line) pt-3.5"
        >
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 wrap-anywhere">
            <h3 className="text-[13px] font-medium">{connection.name}</h3>
            <p className="mint-badge self-center">
              {t(connection.lifetime === "session" ? "models.session" : "models.remembered")}
            </p>
            <p className="mint-hint w-full font-(family-name:--mint-font-code) text-[11.5px]">
              {connection.address}
            </p>
            {connection.keySuffix !== null && (
              <p className="mint-hint font-(family-name:--mint-font-code) text-[11.5px]">
                ••••{connection.keySuffix}
              </p>
            )}
          </div>
          <ModelTrial connection={connection} onDisconnected={() => remove(connection.id)} />
        </section>
      ))}
    </ConnectionSection>
  );
}
