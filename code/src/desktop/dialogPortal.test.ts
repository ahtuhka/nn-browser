import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { resolveDialogModal, resolveDialogPortalContainer } from "../../../interface/src/shared-ui/components/ui/dialog";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("desktop dialog portal", () => {
  it("uses the native panel host and preserves the MV3 body fallback", () => {
    const { document: desktopDocument } = parseHTML('<div data-nn-native-portal-host></div>');
    const { document: mv3Document } = parseHTML("<main></main>");

    expect(resolveDialogPortalContainer(desktopDocument)?.hasAttribute("data-nn-native-portal-host")).toBe(true);
    expect(resolveDialogPortalContainer(mv3Document)).toBeUndefined();
    expect(resolveDialogModal(undefined, desktopDocument)).toBe(false);
    expect(resolveDialogModal(undefined, mv3Document)).toBe(true);
    expect(resolveDialogModal(true, desktopDocument)).toBe(true);
  });

  it("ships the shared dialog geometry and pads direct CRM stage content", () => {
    expect(read("../interface/src/index.css")).toContain('@source "./shared-ui/components/ui/dialog.tsx";');
    expect(read("src/ui/electron/candidate-crm2.css")).toMatch(
      /\.crm2-stage-dialog\s*\{[^}]*padding:\s*var\(--nn-space-modal-padding\)/,
    );
  });
});
