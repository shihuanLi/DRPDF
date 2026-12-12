// Generate a 90-page searchable PDF to reproduce the virtualized-thumbnail bug.
import { writeFileSync } from "node:fs";

const OUT = "E:/AI/workbuddy/APP-PDF/m8fix-probe/90pages.pdf";
const N = 90;
const objs = [];
const pages = [];
for (let i = 0; i < N; i++) pages.push({ content: 4 + i * 2, page: 5 + i * 2, n: i + 1 });
objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
objs[2] = `<< /Type /Pages /Kids [${pages.map((p) => `${p.page} 0 R`).join(" ")}] /Count ${N} >>`;
objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
for (const p of pages) {
  const text = `Page ${p.n} Microcontroller reference handbook reading test sentence.`;
  const stream = `BT /F1 16 Tf 72 720 Td (${text}) Tj ET\n0.8 0.8 0.8 rg 72 700 460 1 re f\n`;
  objs[p.content] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream`;
  objs[p.page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${p.content} 0 R >>`;
}
let out = "%PDF-1.4\n";
const offsets = [0];
for (let i = 1; i < objs.length; i++) {
  offsets[i] = Buffer.byteLength(out, "latin1");
  out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
}
const xref = Buffer.byteLength(out, "latin1");
out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(OUT, out, "latin1");
console.log(`${OUT} ${Buffer.byteLength(out, "latin1")} bytes, ${N} pages`);
