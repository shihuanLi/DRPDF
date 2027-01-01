import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildDraftDocx, cssColorToHex, draftHtmlToWordBodyXml, escapeXml } from "./draftDocx";

describe("draftDocx OOXML generation", () => {
  it("converts rgb() and hex colors to RRGGBB", () => {
    expect(cssColorToHex("rgb(217, 48, 37)")).toBe("D93025");
    expect(cssColorToHex("rgb(26,115,232)")).toBe("1A73E8");
    expect(cssColorToHex("#188038")).toBe("188038");
    expect(cssColorToHex("#f00")).toBe("FF0000");
  });

  it("escapes XML special characters", () => {
    expect(escapeXml(`<tag> & "quote" 'apos'`)).toBe("&lt;tag&gt; &amp; &quot;quote&quot; &apos;apos&apos;");
  });

  it("builds heading styles, bold, wave underline, color and indent runs", () => {
    const html = `
      <h2>Section &amp; <strong>More</strong></h2>
      <p style="margin-left: 40px"><u>under</u> <span class="draft-wavy" style="text-decoration: underline wavy #d93025;">wave</span> <span style="color: rgb(217, 48, 37)">red</span> &lt;tag&gt;</p>
      <blockquote><p>quoted</p></blockquote>`;
    const xml = draftHtmlToWordBodyXml(html, "Title & Co");
    expect(xml).toContain('<w:pStyle w:val="Heading2"/>');
    expect(xml).toContain("<w:b/>");
    expect(xml).toContain('<w:u w:val="single"/>');
    expect(xml).toContain('<w:u w:val="wave"/>');
    expect(xml).toContain('<w:color w:val="D93025"/>');
    expect(xml).toContain('<w:ind w:left="600"/>');
    expect(xml).toContain("Section &amp;");
    expect(xml).toContain("Title &amp; Co");
    expect(xml).not.toContain("<tag>");
    expect(xml).toContain("&lt;tag&gt;");
  });

  it("outputs placeholder paragraphs for images", () => {
    const xml = draftHtmlToWordBodyXml(`<p>Before</p><p><img src="data:image/png;base64,AAAA" alt="diagram" data-draft-image-id="x1"></p>`);
    expect(xml).toContain("[图片: diagram]");
  });

  it("produces a valid zip with all required OOXML parts", async () => {
    const bytes = await buildDraftDocx("My Doc", `<h1>Big</h1><p>Hello <span class="draft-wavy">wavy</span> world</p>`);
    const zip = await JSZip.loadAsync(bytes);
    for (const entry of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/_rels/document.xml.rels"]) {
      expect(zip.file(entry)).not.toBeNull();
    }
    const doc = await zip.file("word/document.xml")!.async("string");
    const styles = await zip.file("word/styles.xml")!.async("string");
    const types = await zip.file("[Content_Types].xml")!.async("string");
    expect(doc).toContain("<w:body>");
    expect(doc).toContain("<w:sectPr>");
    expect(doc).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(doc).toContain("Hello");
    expect(doc).toContain('<w:u w:val="wave"/>');
    expect(styles).toContain('w:styleId="Heading1"');
    expect(styles).toContain('w:styleId="Heading2"');
    expect(styles).toContain('w:styleId="Heading3"');
    expect(types).toContain("/word/styles.xml");
  });
});
