// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import React from "react";

// The exact render config used by SentenceCard for the AI structure analysis (M9 rich-text fix).
function renderStructure(text: string) {
  return renderToStaticMarkup(
    <div className="sc-structure-result sc-md">
      <ReactMarkdown skipHtml disallowedElements={["img", "a", "script", "style"]} remarkPlugins={[remarkBreaks]}>
        {text}
      </ReactMarkdown>
    </div>,
  );
}

// Verbatim style of the AI structure output in the user's screenshot (M8 "Analyze again").
const SAMPLE = `### 1) 主干
- 主语：**Low-density devices**
- 谓语：**are**
- 表语：**STM32F101xx, STM32F102xx and STM32F103xx microcontrollers**

主干：**Low-density devices are ... microcontrollers.**

### 2) 从句
- **where the Flash memory density ranges between 16 and 32 Kbytes**
  - 类型：**定语从句**
  - 引导词：**where**（关系副词，相当于 in which）
  - 修饰：**microcontrollers**

### 3) 介词短语
- **between 16 and 32 Kbytes**：作 **ranges** 的状语，限定范围。

### 4) 非谓语
- 本句没有不定式、-ing 或 -ed 非谓语结构。`;

describe("AI sentence-structure rich-text rendering (M9)", () => {
  const html = renderStructure(SAMPLE);

  it("renders ### headings as real heading elements, not raw markup", () => {
    expect(html).toMatch(/<h3[^>]*>/);
    expect(html).not.toContain("### 1)");
  });

  it("renders **bold** as <strong>, no raw asterisks", () => {
    expect(html).toContain("<strong>Low-density devices</strong>");
    expect(html).not.toContain("**Low-density devices**");
  });

  it("renders bullet lines as list items", () => {
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>");
  });

  it("strip unsafe HTML and links/images even if the model emits them", () => {
    const hostile = renderStructure('### x\n<img src=x onerror=alert(1)>\n[click](javascript:alert(1))\n<script>alert(1)</script>');
    expect(hostile).not.toContain("<img");
    expect(hostile).not.toContain("<script");
    expect(hostile).not.toContain("javascript:");
    expect(hostile).toContain("<h3");
  });
});
