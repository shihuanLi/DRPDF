import { describe, expect, it } from "vitest";
import { draftBodyToEditorHtml, draftPlainText, sanitizeDraftHtml } from "./draftHtml";
import { draftStats, draftToMarkdown, draftToText } from "./draftText";
import type { Draft, DraftImage } from "./drafts";

describe("draftHtml plain text & sanitizer", () => {
  it("extracts clean plain text from rich HTML without tags or script/style content", () => {
    const html = `<style>body{color:red}</style><script>alert(1)</script><h2>Chapter One</h2><p>Hello <b>world</b> &amp; friends.</p><p>Second line<br>after break.</p>`;
    const plain = draftPlainText(html);
    expect(plain).not.toMatch(/<[^>]+>/);
    expect(plain).not.toContain("alert");
    expect(plain).not.toContain("color:red");
    expect(plain).toContain("Chapter One");
    expect(plain).toContain("Hello world & friends.");
    expect(plain).toContain("Second line\nafter break.");
  });

  it("computes stats from HTML without counting tags or attributes", () => {
    const html = `<p>Hello world. This is <span style="color: #d93025; margin-left: 12px;" onclick="x()">rich</span> text.</p><p>Next paragraph.</p>`;
    const s = draftStats(html);
    expect(s.wordCount).toBe(8);
    expect(s.paragraphCount).toBe(2);
  });

  it("sanitizes scripts, event handlers, javascript: URLs and non-whitelist styles", () => {
    const dirty = `<p onclick="alert(1)" style="color: rgb(217, 48, 37); position: fixed; background-image: url(javascript:1)">Hi</p><script>steal()</script><iframe src="https://evil.example"></iframe><img src="javascript:alert(1)" alt="pic" style="width: 80%">`;
    const clean = sanitizeDraftHtml(dirty);
    expect(clean).not.toContain("script");
    expect(clean).not.toContain("iframe");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("position");
    expect(clean).not.toContain("background-image");
    expect(clean).toContain("color: rgb(217, 48, 37)");
    expect(clean).toContain("width: 80%");
    expect(clean).toContain("Hi");
  });

  it("keeps wavy decoration styles and strips non-whitelist tags by unwrapping children", () => {
    const dirty = `<div><article><span class="draft-wavy custom-x" style="text-decoration: underline wavy #d93025; text-underline-offset: 3px; font-family: evil">wavy</span></article></div>`;
    const clean = sanitizeDraftHtml(dirty);
    expect(clean).not.toContain("article");
    expect(clean).not.toContain("custom-x");
    expect(clean).not.toContain("font-family");
    expect(clean).toContain('class="draft-wavy"');
    expect(clean).toContain("wavy");
  });

  it("converts legacy plain text and markdown image markers into editor HTML", () => {
    const legacy = "First plain line & more.\nSecond line.\n\n![photo](draft-image:img42)\n\nLast paragraph.";
    const html = draftBodyToEditorHtml(legacy, (id) => id === "img42" ? { src: "blob:mock-url", caption: "photo", width: 75 } : undefined);
    expect(html).toContain("<p>First plain line &amp; more.<br>Second line.</p>");
    expect(html).toContain('data-draft-image-id="img42"');
    expect(html).toContain('src="blob:mock-url"');
    expect(html).toContain("Last paragraph.");
    expect(draftPlainText(html)).toBe("First plain line & more.\nSecond line.\n\nLast paragraph.");
  });

  it("never emits HTML tags in TXT/MD exports of rich text bodies", () => {
    const draft: Draft = { id: "d1", title: "Rich", body: `<p>Alpha <span style="color: rgb(26, 115, 232)">beta</span> gamma.</p>`, createdAt: 1, updatedAt: 1 };
    const txt = draftToText(draft, []);
    expect(txt).toContain("Alpha beta gamma.");
    expect(txt).not.toContain("<span");
    const md = draftToMarkdown(draft, [], [], null);
    expect(md).toContain("Alpha beta gamma.");
    expect(md).not.toContain("<span");
  });

  it("strips score paragraphs from markdown export when score is null", () => {
    const draft: Draft = { id: "d1", title: "Plain", body: "No scores here.", createdAt: 1, updatedAt: 1 };
    expect(draftToMarkdown(draft, [], [], null)).not.toContain("Writing score");
  });
});
