import { useCallback, useEffect, useRef } from "react";
import { startOcrWorker } from "../ocrWorker";
import { extractOcrLines, joinOcrLines, type OcrBlock, type OcrLineWithBbox } from "./text";

export interface ScreenshotOcrResult {
  /** Full newline-separated recognized text (used by Extract text / Copy). */
  text: string;
  /** Positioned lines for in-place overlay rendering. */
  lines: OcrLineWithBbox[];
}

export interface ScreenshotOcr {
  /** Recognize a cropped screenshot; cancels any earlier job that is still running. */
  run(blob: Blob): Promise<string>;
  /** Recognize a cropped screenshot and return both plain text and positioned lines. */
  runLines(blob: Blob): Promise<ScreenshotOcrResult>;
  cancel(): void;
}

/**
 * Owns a Tesseract worker for the lifetime of one recognition job. The worker is always
 * terminated and the AbortController cleared, including on cancellation and on errors.
 */
export function useScreenshotOcr(): ScreenshotOcr {
  const controllerRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const recognizeBlocks = useCallback(async (blob: Blob): Promise<OcrBlock[]> => {
    cancel();
    const controller = new AbortController();
    controllerRef.current = controller;
    const { signal } = controller;
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      signal.throwIfAborted();
      const worker = await startOcrWorker(signal, ["eng"]);
      try {
        signal.throwIfAborted();
        const { data } = await worker.recognize(bytes as unknown as Parameters<typeof worker.recognize>[0], {}, { blocks: true, text: false });
        signal.throwIfAborted();
        return (data.blocks ?? []) as OcrBlock[];
      } finally {
        await worker.terminate();
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, [cancel]);

  const run = useCallback(async (blob: Blob): Promise<string> => {
    return joinOcrLines(await recognizeBlocks(blob));
  }, [recognizeBlocks]);

  const runLines = useCallback(async (blob: Blob): Promise<ScreenshotOcrResult> => {
    const blocks = await recognizeBlocks(blob);
    return { text: joinOcrLines(blocks), lines: extractOcrLines(blocks) };
  }, [recognizeBlocks]);

  return { run, runLines, cancel };
}
