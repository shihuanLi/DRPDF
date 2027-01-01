import { describe, expect, it } from "vitest";
import type { EditTarget } from "./contentEditor.worker";
import { buildReflowPlan, clusterParagraphs, computeLinePlacements, groupLines, wrapParagraph, type ParagraphBlock } from "./paragraphLayout";

const MEDIA_BOX = [0, 0, 612, 792];

function makeTarget(index: number, label: string, baseline: number, left = 74.5, size = 11.5, extra: Partial<EditTarget> = {}): EditTarget {
  const width = label.length * size * 0.5;
  return {
    index, end: index, kind: "text", label, box: [left, baseline - 2.7, left + width, baseline + 8.6],
    renderMode: 0,
    style: { origin: [left, baseline], axis: [1, 0], size, flags: 4, bold: false, color: "rgb(28 27 25)" },
    ...extra,
  };
}

/** Build contiguous objectTypes from a cluster of targets, marking a middle object as an image. */
function typesFor(targets: readonly EditTarget[], imageAt?: number): number[] {
  const last = Math.max(...targets.map(t => t.end));
  const types = new Array(last + 1).fill(1);
  if (imageAt !== undefined) types[imageAt] = 3;
  return types;
}

describe("A1 paragraph clustering", () => {
  it("merges same-baseline runs into one LineBox with inferred word spaces", () => {
    const targets = [
      makeTarget(0, "Press", 654, 74.5),
      makeTarget(1, "Ctrl", 654, 108.8, 10),
    ];
    const lines = groupLines(targets);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe("Press Ctrl");
    expect(lines[0].index).toBe(0);
    expect(lines[0].end).toBe(1);
  });

  it("clusters same-style lines with consistent leading and left margin", () => {
    const targets = [
      makeTarget(0, "First line here", 654),
      makeTarget(1, "Second line here", 636),
      makeTarget(2, "Third line here", 618.75),
    ];
    const blocks = clusterParagraphs(targets, MEDIA_BOX, { objectTypes: typesFor(targets) });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].lineCount).toBe(3);
    expect(blocks[0].firstIndex).toBe(0);
    expect(blocks[0].lastIndex).toBe(2);
    expect(blocks[0].leading).toBeCloseTo(17.625, 2);
    expect(blocks[0].align).toBe("left");
    expect(blocks[0].box[3] - blocks[0].box[1]).toBeLessThan(0.6 * MEDIA_BOX[3]);
  });

  it("separates a title (different size, color, leading) from body lines", () => {
    const title = makeTarget(0, "Finding text", 686.25, 74.5, 16.99, {
      style: { origin: [74.25, 686.25], axis: [1, 0], size: 16.99, flags: 4, bold: false, color: "rgb(184 64 44)" },
    });
    const body = [
      makeTarget(1, "Press Ctrl + F and type a word", 654),
      makeTarget(2, "times in the passage below", 636),
      makeTarget(3, "matching page with a snippet", 618.75),
    ];
    const blocks = clusterParagraphs([title, ...body], MEDIA_BOX, { objectTypes: typesFor([title, ...body]) });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].firstIndex).toBe(1);
    expect(blocks[0].lastIndex).toBe(3);
    expect(blocks.some(b => b.firstIndex <= 0 && b.lastIndex >= 0)).toBe(false);
  });

  it("splits a cluster when an image sits between lines", () => {
    const targets = [
      makeTarget(0, "First line", 654),
      makeTarget(1, "", 645), // placeholder covered by image object below
      makeTarget(2, "Second line", 636),
      makeTarget(3, "Third line", 618.75),
    ].filter(t => t.label);
    const types = typesFor([makeTarget(0, "a", 654), makeTarget(1, "b", 645), makeTarget(2, "c", 636), makeTarget(3, "d", 618)]);
    types[1] = 3;
    const blocks = clusterParagraphs(targets, MEDIA_BOX, { objectTypes: types });
    expect(blocks.some(b => b.firstIndex <= 0 && b.lastIndex >= 2)).toBe(false);
    expect(blocks.some(b => b.firstIndex === 2 && b.lastIndex === 3)).toBe(true);
  });

  it("splits a cluster when a cross-width vector path intersects the block band", () => {
    const targets = [
      makeTarget(0, "First line", 654),
      makeTarget(1, "Second line", 636),
    ];
    const vectorBoxes = [{ index: 0, box: [70, 640, 540, 641] }];
    const blocks = clusterParagraphs(targets, MEDIA_BOX, { objectTypes: typesFor(targets), vectorBoxes });
    expect(blocks).toHaveLength(0);
  });

  it("rejects vertical / fitted / Arabic / unreadable candidates", () => {
    const vertical = makeTarget(0, "Vertical", 654, 74.5, 11.5, {
      style: { origin: [74.5, 654], axis: [0, 1], size: 11.5, flags: 4, bold: false, color: "rgb(0 0 0)" },
    });
    const fitted = makeTarget(1, "Fitted", 636, 74.5, 11.5, { fitted: { width: 40, baseline: 2 } });
    const arabic = makeTarget(2, "مرحبا", 618.75, 74.5, 11.5);
    const blocks = clusterParagraphs([vertical, fitted, arabic], MEDIA_BOX);
    expect(blocks).toHaveLength(0);
  });

  it("supports centered and right-aligned blocks", () => {
    const measure = (s: string) => s.length * 6;
    const centered: EditTarget[] = [
      makeTarget(0, "Centered one", 654, 240, 11.5, { centered: true }),
      makeTarget(1, "Centered two", 636, 243, 11.5, { centered: true }),
    ];
    const centerBlock = clusterParagraphs(centered, MEDIA_BOX, { objectTypes: typesFor(centered) });
    expect(centerBlock).toHaveLength(1);
    expect(centerBlock[0].align).toBe("center");
    expect(computeLinePlacements(centerBlock[0], ["Centered one"], [measure("Centered one")]).lines[0].origin[0])
      .toBeCloseTo((centerBlock[0].leftMargin + centerBlock[0].rightMargin) / 2 - measure("Centered one") / 2, 5);

    const short = "Right one", long = "A much longer right aligned line";
    const right: EditTarget[] = [
      makeTarget(2, short, 654, 500 - short.length * 5.75),
      makeTarget(3, long, 636, 500 - long.length * 5.75),
    ];
    const rightBlock = clusterParagraphs(right, MEDIA_BOX, { objectTypes: typesFor(right) });
    expect(rightBlock).toHaveLength(1);
    expect(rightBlock[0].align).toBe("right");
  });
});

describe("A2 wrapping, alignment and capacity", () => {
  const measure = (s: string) => s.length * 5.75;
  const lines: EditTarget[] = [
    makeTarget(0, "times in the passage below. Every match is highlighted, and the results list shows each", 654),
    makeTarget(1, "matching page with a snippet. Another line of ordinary text inside the same paragraph", 636),
    makeTarget(2, "matching page with a snippet. Another line of ordinary text inside the same paragraph", 618.75),
  ];
  const [block] = clusterParagraphs(lines, MEDIA_BOX, { objectTypes: typesFor(lines) }) as [ParagraphBlock];

  it("greedily wraps by width and splits overlong words by grapheme", () => {
    expect(wrapParagraph("one two three four", { width: 45, measure: s => s.length * 6 })).toEqual(["one two", "three", "four"]);
    expect(wrapParagraph("aaaaaaaaaaaa", { width: 25, measure: s => s.length * 6 })).toEqual(["aaaa", "aaaa", "aaaa"]);
    expect(wrapParagraph("a\n\nb", { width: 100, measure: s => s.length * 6 })).toEqual(["a", "b"]);
  });

  it("fits a modest edit inside the block with strictly decreasing baselines", () => {
    const plan = buildReflowPlan(block, "A modest replacement that stays inside the original paragraph box.", measure);
    expect(plan.fitsInBlock).toBe(true);
    expect(plan.lines.length).toBeGreaterThanOrEqual(1);
    expect(plan.leading).toBeGreaterThanOrEqual(0.75 * block.fontSize);
    for (let k = 1; k < plan.lines.length; k++) {
      expect(plan.lines[k - 1].origin[1] - plan.lines[k].origin[1]).toBeCloseTo(plan.leading, 5);
    }
    expect(plan.lines[0].origin[1]).toBeLessThanOrEqual(block.box[3]);
    const lastBottom = plan.lines[plan.lines.length - 1].origin[1] - 0.25 * block.fontSize;
    expect(lastBottom).toBeGreaterThanOrEqual(block.box[1]);
  });

  it("rejects an over-capacity edit instead of compressing leading", () => {
    const plan = buildReflowPlan(block, "word ".repeat(600), measure);
    expect(plan.fitsInBlock).toBe(false);
    expect(plan.reason).toContain("放不进");
  });
});

// Verified against real public/sample.pdf page 2 via PDFium WASM probe (qa-m21-reflow/dump-page2.mjs).
const REAL_TARGETS: EditTarget[] = [
  {"index":0,"end":11,"kind":"text","label":"Finding text","box":[75.61,682.27,170.41,699.01],"renderMode":0,"style":{"origin":[74.25,686.25],"axis":[0.75,0],"size":16.99,"flags":4,"bold":false,"color":"rgb(184 64 44)"}},
  {"index":12,"end":17,"kind":"text","label":"Press ","box":[75.31,653.87,100.46,662.16],"renderMode":0,"style":{"origin":[74.25,654],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":20,"end":23,"kind":"text","label":"Ctrl","box":[108.82,653.89,123.03,661.51],"renderMode":0,"style":{"origin":[108.36,654],"axis":[0.75,0],"size":10,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":24,"end":26,"kind":"text","label":" + ","box":[128.59,654,139.6,660.08],"renderMode":0,"style":{"origin":[128.59,654],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":29,"end":29,"kind":"text","label":"F","box":[148.42,654,151.97,661.1],"renderMode":0,"style":{"origin":[147.5,654],"axis":[0.75,0],"size":10,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":30,"end":72,"kind":"text","label":" and type a word to search. Try searching for ","box":[157.14,651.31,381.72,662.76],"renderMode":0,"style":{"origin":[157.14,654],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":73,"end":82,"kind":"text","label":"lighthouse","box":[385.63,651.31,441.8,662.63],"renderMode":0,"style":{"origin":[384.88,654],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":83,"end":102,"kind":"text","label":": it appears several","box":[442.76,651.37,534.96,662.63],"renderMode":0,"style":{"origin":[442.13,654],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":103,"end":187,"kind":"text","label":"times in the passage below. Every match is highlighted, and the results list shows each","box":[74.49,633.31,509.26,644.63],"renderMode":0,"style":{"origin":[74.25,636],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":188,"end":216,"kind":"text","label":"matching page with a snippet.","box":[75.18,616.06,226.6,627.38],"renderMode":0,"style":{"origin":[74.25,618.75],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":217,"end":241,"kind":"text","label":"A short passage to search","box":[74.31,582.83,223.4,595.13],"renderMode":0,"style":{"origin":[74.25,585.75],"axis":[0.75,0],"size":12.49,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
  {"index":242,"end":321,"kind":"text","label":"The lighthouse stood at the end of a long stone pier, its lamp turning slowly through the","box":[74.48,553.06,521.86,564.51],"renderMode":0,"style":{"origin":[74.25,555.75],"axis":[0.75,0],"size":11.5,"flags":4,"bold":false,"color":"rgb(28 27 25)"}},
];
const REAL_OBJECT_TYPES: number[] = [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,2,2,1,1,1,1,1,1,1,2,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1];
const REAL_VECTOR_BOXES = [{"index":18,"box":[103.5,650.25,128.25,665.25]},{"index":19,"box":[103.5,650.25,128.25,665.25]},{"index":27,"box":[142.5,650.25,157.5,665.25]},{"index":28,"box":[142.5,650.25,157.5,665.25]}];

describe("A1 against real sample.pdf page 2 (WASM-verified probe)", () => {
  it("clusters the 3-line paragraph containing lighthouse and excludes the Finding text title", () => {
    const blocks = clusterParagraphs(REAL_TARGETS, MEDIA_BOX, { objectTypes: REAL_OBJECT_TYPES, vectorBoxes: REAL_VECTOR_BOXES });
    const lighthouse = blocks.find(b => b.firstIndex <= 73 && b.lastIndex >= 82);
    expect(lighthouse).toBeDefined();
    expect(lighthouse!.lineCount).toBe(3);
    expect(lighthouse!.firstIndex).toBe(12);
    expect(lighthouse!.lastIndex).toBe(216);
    expect(lighthouse!.leading).toBeCloseTo(17.63, 1);
    expect(lighthouse!.fontSize).toBeCloseTo(11.5, 1);
    expect(lighthouse!.leftMargin).toBeCloseTo(74.5, 1);
    expect(lighthouse!.rightMargin).toBeCloseTo(535, 1);
    expect(lighthouse!.align).toBe("left");
    expect(blocks.some(b => b.firstIndex <= 0 && b.lastIndex >= 11)).toBe(false);
  });
});
