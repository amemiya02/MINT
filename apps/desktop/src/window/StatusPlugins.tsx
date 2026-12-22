import { lazy, Suspense } from "react";
import type { Platform } from "../platform/platform.ts";
import { canPresentSlides } from "../plugins/host.ts";
import { PluginEntries, useInstallations } from "../plugins/Plugins.tsx";
import { useDialect } from "../settings/useDialect.ts";
import type { Tab, TabStore } from "../tabs/tab-store.ts";

const PresentationEntry = lazy(() =>
  import("../plugins/Presentation.tsx").then((m) => ({ default: m.PresentationEntry })),
);
const ZoteroCitation = lazy(() =>
  import("../plugins/ZoteroCitation.tsx").then((m) => ({ default: m.ZoteroCitation })),
);

/** What enabled plugins add to the status bar for the active document. */
export function StatusPlugins(props: {
  readonly platform: Platform;
  readonly store: TabStore;
  readonly tab: Tab;
  /** Insert text at the selection. Returns whether there was an editor to insert into. */
  readonly insert: (text: string) => boolean;
}) {
  const { platform, store, tab } = props;
  const plugins = useInstallations();
  const dialect = useDialect();
  return (
    <Suspense fallback={null}>
      <PluginEntries readDocument={() => store.editor(tab.id)?.getWordCount() ?? null} />
      {canPresentSlides(plugins) && (
        <PresentationEntry
          key={tab.id}
          editor={store.editor(tab.id)}
          dialect={dialect}
          platform={platform}
          path={tab.path}
        />
      )}
      {plugins
        .filter((i) => i.enabled && i.manifest.citation === "zotero")
        .map((i) => (
          <ZoteroCitation
            key={JSON.stringify([tab.id, i.manifest.id])}
            id={i.manifest.id}
            granted={i.grants.includes("zotero.read") && i.grants.includes("document.write")}
            insert={props.insert}
          />
        ))}
    </Suspense>
  );
}
