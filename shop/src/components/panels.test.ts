import { describe, expect, it } from "vitest";
import { panelWidths } from "./PrintExport";
describe("panelWidths", () => {
  it("keeps small prints as one file", () => expect(panelWidths(180, 200)).toEqual([180]));
  it("splits wide prints into equal panels", () => expect(panelWidths(700, 200)).toEqual([175, 175, 175, 175]));
  it("one file when split is off", () => expect(panelWidths(900, 0)).toEqual([900]));
});
