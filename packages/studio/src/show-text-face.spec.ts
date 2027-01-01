import { describe, expect, it, vi } from "vitest";
import { show_text } from "../runtime/blocks/executors/show-text";

describe("the face of a text block", () => {
  it("is shown when it is told by its id alone, as the schema of the block says", async () => {
    const showText = vi.fn(async () => undefined);
    await show_text({ player: { showText } } as any, { text: "Hello", faceset: "baker" });
    expect(showText).toHaveBeenCalledWith("Hello", expect.objectContaining({ face: { id: "baker", expression: "default" } }));
  });

  it("keeps the expression that was chosen", async () => {
    const showText = vi.fn(async () => undefined);
    await show_text({ player: { showText } } as any, { text: "Hello", faceset: { id: "baker", expression: "happy" } });
    expect(showText).toHaveBeenCalledWith("Hello", expect.objectContaining({ face: { id: "baker", expression: "happy" } }));
  });

  it("is left out when none was chosen", async () => {
    const showText = vi.fn(async () => undefined);
    await show_text({ player: { showText } } as any, { text: "Hello" });
    expect(showText).toHaveBeenCalledWith("Hello", expect.objectContaining({ face: undefined }));
  });
});
