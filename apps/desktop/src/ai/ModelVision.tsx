import { useT } from "../i18n/index.ts";
import { usePlatform } from "../platform/context.ts";
import { Button } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import type { SendModelMessage } from "./model.ts";
import { Store, useStore } from "./observable.ts";
import type { WritingRecipient } from "./writing-recipients.ts";

type Status = "checking" | "verified" | "failed";

export interface VisionCheck {
  readonly status?: Status;
  readonly verified: boolean;
  readonly run: () => void;
}

/** Which saved models can read images. One answer serves the whole window until it closes. */
class VisionChecks extends Store<{ readonly checks: ReadonlyMap<string, Status> }> {
  constructor(private readonly send: SendModelMessage) {
    super({ checks: new Map() });
  }

  async run(modelId: string) {
    if (this.getState().checks.get(modelId) === "checking") return;
    this.record(modelId, "checking");
    this.record(modelId, (await checkSample(this.send, modelId)) ? "verified" : "failed");
  }

  private record(modelId: string, status: Status) {
    this.set({ checks: new Map(this.getState().checks).set(modelId, status) });
  }
}

const windowChecks = new WeakMap<SendModelMessage, VisionChecks>();

function visionChecks(send: SendModelMessage) {
  const checks = windowChecks.get(send) ?? new VisionChecks(send);
  windowChecks.set(send, checks);
  return checks;
}

/** Whether a recipient can read images. Only a model can show it: an Agent receives text alone. */
export function useModelVision() {
  const checks = visionChecks(usePlatform().sendModelMessage);
  const known = useStore(checks, (state) => state.checks);
  return (recipient?: WritingRecipient): VisionCheck | undefined => {
    if (recipient?.kind !== "model") return;
    const { modelId } = recipient;
    const status = known.get(modelId);
    return { status, verified: status === "verified", run: () => void checks.run(modelId) };
  };
}

async function checkSample(send: SendModelMessage, modelId: string): Promise<boolean> {
  try {
    const sample = document.createElement("canvas");
    sample.width = 192;
    sample.height = 96;
    const drawing = sample.getContext("2d");
    if (!drawing) return false;
    drawing.fillStyle = "#00bc00";
    drawing.fillRect(0, 0, 96, 96);
    drawing.fillStyle = "#ffff00";
    drawing.fillRect(96, 0, 96, 96);
    const reply = await send({ id: modelId }, [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Name the two colors in this sample image from left to right. Reply with just two basic English color names separated by a comma.",
          },
          { type: "image_url", image_url: { url: sample.toDataURL("image/png") } },
        ],
      },
    ]);
    return (
      (reply.finishReason === null || reply.finishReason === "stop") &&
      /^green\s*,\s*yellow\.?$/i.test(reply.text.trim())
    );
  } catch {
    return false;
  }
}

export function VisionControl({ check }: { readonly check: VisionCheck }) {
  const t = useT();
  if (check.status === "verified")
    return (
      <p role="status" className="mint-badge mint-badge-success self-start">
        <Icon name="check" size={11} />
        {t("materials.visionVerified")}
      </p>
    );
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Button className="mint-btn-sm" disabled={check.status === "checking"} onClick={check.run}>
          {t("materials.checkVision")}
        </Button>
        <p className="mint-hint">{t("materials.visionSample")}</p>
      </div>
      {check.status && (
        <p
          role="status"
          className={check.status === "checking" ? "mint-working" : "mint-notice mint-notice-warn"}
        >
          {t(`materials.vision.${check.status}`)}
        </p>
      )}
    </div>
  );
}
