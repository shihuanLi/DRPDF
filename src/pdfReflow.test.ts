import { describe, expect, it } from "vitest";
import { measureWithStandardFont, reflowBlockInPdfium } from "./pdfReflow";
import type { ParagraphBlock } from "./paragraphLayout";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";

const UNSUPPORTED_CHAR_MESSAGE = "暂不支持该字符，请用写作/导出 Word 方式";

function makeBlock(): ParagraphBlock {
  const line = (text: string, baseline: number): ParagraphBlock["lines"][number] => ({
    index: 0,
    end: 0,
    text,
    box: [74.5, baseline - 2.7, 300, baseline + 8.6],
    origin: [74.5, baseline],
    axis: [1, 0],
    fontSize: 11.5,
    color: "rgb(28 27 25)",
    bold: false,
    italic: false,
    align: "left",
    styleKey: "11.5/rgb(28 27 25)/4/0/0/1,0",
  });
  return {
    id: "p-test",
    lines: [line("Original line one", 654), line("Original line two", 636.4)],
    box: [74.5, 625, 535, 665],
    firstIndex: 0,
    lastIndex: 1,
    leading: 17.6,
    leftMargin: 74.5,
    rightMargin: 535,
    align: "left",
    fontSize: 11.5,
    color: "rgb(28 27 25)",
    bold: false,
    italic: false,
    fontTag: "Helvetica",
    lineCount: 2,
  };
}

describe("measureWithStandardFont WinAnsi encoding guard", () => {
  it("throws the friendly UNSUPPORTED_CHAR_MESSAGE for Chinese input", () => {
    const measure = measureWithStandardFont(11.5, "Helvetica");
    expect(() => measure("「这是一段中文测试内容」")).toThrow(UNSUPPORTED_CHAR_MESSAGE);
  });

  it("throws the friendly UNSUPPORTED_CHAR_MESSAGE for Greek input", () => {
    const measure = measureWithStandardFont(11.5, "Helvetica");
    expect(() => measure("ΑΒΓΔ ελληνικά δοκιμή")).toThrow(UNSUPPORTED_CHAR_MESSAGE);
  });

  it("throws the friendly UNSUPPORTED_CHAR_MESSAGE for Cyrillic input", () => {
    const measure = measureWithStandardFont(11.5, "Helvetica");
    expect(() => measure("Привет мир тест")).toThrow(UNSUPPORTED_CHAR_MESSAGE);
  });

  it("measures pure Latin text without false rejection", () => {
    const measure = measureWithStandardFont(11.5, "Helvetica");
    expect(measure("a coastal lighthouse with a rotating beacon")).toBeGreaterThan(0);
  });
});

describe("reflowBlockInPdfium non-WinAnsi rejection", () => {
  it.each([
    ["Chinese", "「这是一段中文测试内容」"],
    ["Greek", "ΑΒΓΔ ελληνικά δοκιμή"],
    ["Cyrillic", "Привет мир тест"],
  ])("rejects %s content with UNSUPPORTED_CHAR_MESSAGE before touching WASM", async (_name, text) => {
    // No WASM method may be invoked: measurement fails first, guaranteeing atomic no-op.
    const m = new Proxy({}, { get() { throw new Error("WASM must not be called"); } }) as unknown as WrappedPdfiumModule;
    await expect(reflowBlockInPdfium(m, 0, 0, makeBlock(), text)).rejects.toThrow(UNSUPPORTED_CHAR_MESSAGE);
  });
});
