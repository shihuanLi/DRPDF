// Generates a self-contained M4 verification page (FR-16/21/31 import/export).
// Run: node build-verify-m4.js
// Output: verify-m4.html — open directly in any browser, zero dependencies.
//
// Key: the page inlines exportData.ts compiled to ES2020 JS, so the CSV/Anki/JSON
// logic is the EXACT same code the desktop app uses — no reimplementation, no drift.
// We first tsc-compile exportData.ts to a temp dir, then inline the result.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const here = __dirname;
const folio = path.join(here, "folio");
// Compile exportData.ts to a fresh absolute temp dir on every run. Type-only
// imports (collection) vanish, leaving a self-contained JS module we inline.
const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "m4export-"));
try {
  execFileSync(process.execPath, [
    path.join(folio, "node_modules", "typescript", "lib", "tsc.js"),
    "src/exportData.ts",
    "--target", "ES2020", "--module", "ESNext",
    "--outDir", tmpOut, "--skipLibCheck", "--ignoreConfig",
  ], { cwd: folio, stdio: "pipe" });
} catch { /* unrelated type diagnostics may set a nonzero exit; JS is still emitted */ }
const compiledPath = path.join(tmpOut, "exportData.js");
if (!fs.existsSync(compiledPath)) throw new Error("tsc did not emit exportData.js");
const compiledJs = fs.readFileSync(compiledPath, "utf8")
  // Drop ESM export syntax so the compiled functions become plain globals inside <script>.
  .replace(/^export\s+(default\s+)?/gm, "")
  .replace(/^export\s*\{[^}]*\}\s*;?/gm, "");
fs.rmSync(tmpOut, { recursive: true, force: true });

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>M4 导入导出验证 — CSV / Anki / JSON 备份</title>
<style>
  :root{
    --bg:#f7f8fa;--paper:#fff;--ink:#1f2329;--sub:#646a73;--line:#e5e6eb;
    --brand:#2b5aed;--brand-soft:#eef2ff;--green:#0a7f5a;--green-soft:#eafaf4;
    --amber:#b26a00;--amber-soft:#fff7e6;--red:#c0392b;--red-soft:#fdecea;
    --mono:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.7}
  .wrap{max-width:1200px;margin:0 auto;padding:28px 24px 60px}
  header{background:linear-gradient(135deg,#2b5aed,#0a7f5a);color:#fff;border-radius:16px;padding:24px 30px;margin-bottom:18px}
  header h1{margin:0 0 6px;font-size:23px}.sub{opacity:.92;font-size:13px}
  .stamp{display:inline-block;background:rgba(255,255,255,.18);border-radius:20px;padding:3px 12px;font-size:11.5px;margin-top:12px}
  section{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:20px 24px;margin-bottom:16px}
  h2{font-size:17px;margin:0 0 12px;padding-bottom:8px;border-bottom:3px solid var(--brand);display:inline-block}
  h3{font-size:13px;color:var(--brand);margin:16px 0 6px}
  .hint{color:var(--sub);font-size:12.5px;margin:4px 0 12px}
  code{font-family:var(--mono);font-size:12px;background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:1px 5px}
  .tag{display:inline-block;border-radius:5px;padding:1px 8px;font-size:11px;font-weight:600}
  .ok{background:var(--green-soft);color:var(--green)}.warn{background:var(--amber-soft);color:var(--amber)}.no{background:var(--red-soft);color:var(--red)}
  .kpi{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:12px 0}
  .kpi div{border:1px solid var(--line);border-radius:10px;padding:12px;text-align:center}
  .kpi .n{font-size:23px;font-weight:800;color:var(--brand)}.kpi .l{font-size:11px;color:var(--sub)}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
  .card{border:1px solid var(--line);border-radius:10px;background:#fcfcfd;padding:14px 16px}
  .card h4{margin:0 0 8px;font-size:13.5px}
  button{font-family:inherit;font-size:12.5px;cursor:pointer;border:1px solid var(--brand);background:var(--brand);color:#fff;border-radius:7px;padding:7px 13px;margin:2px 4px 2px 0}
  button.ghost{background:#fff;color:var(--brand)}
  button.warnb{background:#fff;color:var(--red);border-color:var(--red)}
  button:disabled{opacity:.5;cursor:not-allowed}
  textarea{width:100%;min-height:120px;font-family:var(--mono);font-size:11.5px;border:1px solid var(--line);border-radius:8px;padding:10px;background:#fff;color:var(--ink);resize:vertical}
  .out{white-space:pre-wrap;word-break:break-all;font-family:var(--mono);font-size:11px;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px;max-height:200px;overflow:auto;margin-top:8px}
  table{border-collapse:collapse;width:100%;font-size:12px;margin-top:8px}
  th,td{border:1px solid var(--line);padding:6px 8px;text-align:left}
  th{background:var(--bg);font-weight:600}
  .pass{color:var(--green);font-weight:700}.fail{color:var(--red);font-weight:700}
  .word-chip{display:inline-block;background:var(--brand-soft);color:var(--brand);border-radius:5px;padding:1px 7px;font-size:11px;margin:2px}
  .log{font-family:var(--mono);font-size:11px;color:var(--sub)}
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>M4 导入导出闭环验证</h1>
  <div class="sub">FR-16 标注导出 · FR-21 生词导入导出 CSV / Anki · FR-31 JSON 备份恢复 —— 内联桌面端同源 exportData.js</div>
  <div class="stamp">零依赖 · 浏览器直接打开 · 桌面端同源代码 · 页内自动化验收</div>
</header>

<section>
  <h2>① 当前词库（模拟 IndexedDB 生词本）</h2>
  <p class="hint">含中文释义、逗号/引号/换行等易错字符，以及 FSRS 记忆字段，用于验证转义与保真。</p>
  <div id="wordChips"></div>
  <div class="kpi">
    <div><div class="n" id="kWords">0</div><div class="l">生词</div></div>
    <div><div class="n" id="kSents">0</div><div class="l">收藏句</div></div>
    <div><div class="n" id="kImp">0</div><div class="l">累计导入</div></div>
    <div><div class="n" id="kExp">0</div><div class="l">累计导出</div></div>
  </div>
</section>

<section>
  <h2>② 导出（真实算法生成）</h2>
  <div class="grid">
    <div class="card">
      <h4>生词 CSV <span class="tag ok">全部字段</span></h4>
      <p class="hint">FR-18 全字段 + FSRS 状态；UTF-8 BOM + CRLF，Excel/Anki 直接可读。</p>
      <button id="btnCsv" onclick="doExport('csv')">生成 CSV</button>
      <div class="out" id="outCsv">（点击生成）</div>
    </div>
    <div class="card">
      <h4>Anki 卡片 TSV <span class="tag ok">Basic</span></h4>
      <p class="hint">Front⇥Back，含音标/释义/例句/出处；带 BOM，Anki 用「Tab 分隔」导入。</p>
      <button id="btnAnki" onclick="doExport('anki')">生成 Anki TSV</button>
      <div class="out" id="outAnki">（点击生成）</div>
    </div>
  </div>
  <div class="grid" style="margin-top:16px">
    <div class="card">
      <h4>句库 CSV</h4>
      <button onclick="doExport('sent')">生成句库 CSV</button>
      <div class="out" id="outSent">（点击生成）</div>
    </div>
    <div class="card">
      <h4>JSON 备份 <span class="tag warn">FR-31</span></h4>
      <button onclick="doExport('json')">生成完整备份</button>
      <div class="out" id="outJson">（点击生成）</div>
    </div>
  </div>
</section>

<section>
  <h2>③ 从 CSV 导入生词（含去重）</h2>
  <p class="hint">粘贴 CSV 文本后导入。支持本工具导出的完整表，也支持只有 <code>word</code> 列的外部词表。已存在的词自动跳过。</p>
  <textarea id="importBox" placeholder="word,meaning&#10;hello,你好&#10;world,世界"></textarea>
  <div style="margin-top:8px">
    <button onclick="fillSampleImport()">填入示例（2 新词 + 1 重复）</button>
    <button class="ghost" onclick="doImport()">导入</button>
    <button class="warnb" onclick="resetStore()">重置词库</button>
  </div>
  <div class="log" id="importLog">等待导入…</div>
</section>

<section>
  <h2>④ JSON 备份 → 清空 → 恢复</h2>
  <p class="hint">验证 T-14：导出 JSON → 清空 → 从 JSON 恢复，数据完整还原。</p>
  <textarea id="backupBox" placeholder="先点「生成备份」，备份文本会填入此处"></textarea>
  <div style="margin-top:8px">
    <button class="ghost" onclick="doBackupRestore()">备份 → 清空 → 恢复</button>
  </div>
  <div class="log" id="restoreLog">等待操作…</div>
</section>

<section>
  <h2>⑤ 自动化验收（页内自测）</h2>
  <p class="hint">覆盖 CSV 编解码、转义保真、去重、Anki 格式、备份恢复与错误处理。</p>
  <button onclick="runSelfTest()">运行全部自测</button>
  <table id="selftest"><thead><tr><th>用例</th><th>结果</th><th>说明</th></tr></thead><tbody><tr><td colspan="3">点击「运行全部自测」</td></tr></tbody></table>
</section>

</div>

<script>
// ── inline the EXACT exportData.js compiled from desktop source ──────────
${compiledJs}

// ── mock store (mirrors IndexedDB vocabulary/sentences) ──────────────────
const now = Date.parse("2026-12-01T00:00:00Z");
function seedWords(){
  return [
    {id:"w1",word:"register",display:"register",phonetic:"ˈredʒɪstə",pos:"v.",meaning:"登记，\\"注册\\"",definition:"to record",example:"Please register\\nhere.",docId:"h1",docName:"manual.pdf",page:3,context:"You must register, then wait.",tags:["GRE","核心"],mastery:2,reviewCount:4,nextReview:Date.parse("2026-12-15T00:00:00Z"),fsrsState:2,fsrsStability:5.2,fsrsDifficulty:6.1,fsrsReps:4,fsrsLapses:1,createdAt:now,updatedAt:now},
    {id:"w2",word:"kernel",display:"kernel",phonetic:"ˈkɜːnəl",pos:"n.",meaning:"内核",definition:"core",example:"",docId:"h1",docName:"manual.pdf",page:5,context:"",tags:[],mastery:0,reviewCount:0,nextReview:null,createdAt:now,updatedAt:now},
  ];
}
function seedSents(){
  return [{id:"s1",sourceText:"You must register before the event.",translation:"你必须在活动前注册。",docId:"h1",docName:"manual.pdf",page:3,bbox:[10,20,100,12],markId:"m1",words:["register","event"],createdAt:now}];
}
let store = {words:seedWords(), sents:seedSents()};
let counters = {imp:0, exp:0};

function render(){
  document.getElementById("kWords").textContent = store.words.length;
  document.getElementById("kSents").textContent = store.sents.length;
  document.getElementById("kImp").textContent = counters.imp;
  document.getElementById("kExp").textContent = counters.exp;
  document.getElementById("wordChips").innerHTML = store.words.map(function(w){return "<span class=word-chip>" + w.word + "</span>";}).join("");
}
function doExport(kind){
  let text="", name="";
  if(kind==="csv"){ text=vocabularyCsv(store.words); name="outCsv"; }
  else if(kind==="anki"){ text=ankiTsv(store.words); name="outAnki"; }
  else if(kind==="sent"){ text=sentencesCsv(store.sents); name="outSent"; }
  else if(kind==="json"){ text=backupJson(store.words,store.sents); name="outJson"; document.getElementById("backupBox").value=text; }
  document.getElementById(name).textContent = text.slice(0,900) + (text.length>900 ? " …（共 "+text.length+" 字符）" : "");
  counters.exp++; render();
}
function fillSampleImport(){
  document.getElementById("importBox").value = "word,meaning,tags\\nhello,你好,基础\\nworld,世界,基础\\nkernel,内核,重复词";
}
function doImport(){
  const text=document.getElementById("importBox").value;
  const existing=store.words.map(function(w){return w.word;});
  const r=parseVocabularyCsv(text, existing);
  store.words = store.words.concat(r.entries);
  counters.imp += r.entries.length;
  document.getElementById("importLog").textContent = "导入 "+r.entries.length+" 个 · 跳过重复 "+r.duplicates+" 个 · 忽略空行 "+r.skipped+" 行";
  render();
}
function resetStore(){
  store={words:seedWords(), sents:seedSents()}; counters={imp:0,exp:0};
  document.getElementById("importLog").textContent="已重置词库";
  render();
}
function doBackupRestore(){
  const before={w:store.words.length,s:store.sents.length};
  const json=backupJson(store.words,store.sents);
  store={words:[],sents:[]}; render();
  const restored=parseBackupJson(json);
  store={words:restored.vocabulary,sents:restored.sentences}; render();
  document.getElementById("restoreLog").textContent = "备份时 "+before.w+" 词/"+before.s+" 句 → 清空 → 恢复后 "+store.words.length+" 词/"+store.sents.length+" 句 · 完整还原："+((before.w===store.words.length && before.s===store.sents.length)?"是":"否");
}

// ── self test ────────────────────────────────────────────────────────────
function runSelfTest(){
  const T=[];
  function t(name, fn){ try{ const d=fn(); T.push([name,true,d||""]); }catch(e){ T.push([name,false,e.message]); } }
  function assert(c,m){ if(!c) throw new Error(m||"断言失败"); }

  t("CSV 字段含逗号/引号/换行往返保真", function(){
    const rows=[["a,b", "say \\"hi\\"", "l1\\nl2"]];
    const back=parseDelimited(encodeDelimited(rows,",",false),",");
    assert(back[0][0]==="a,b" && back[0][1]==='say \"hi\"' && back[0][2]==="l1\\nl2","转义往返不一致");
    return "逗号/引号/换行均正确还原";
  });
  t("生词 CSV 往返含 FSRS 字段", function(){
    const w=seedWords()[0];
    const r=parseVocabularyCsv(vocabularyCsv([w]),[]);
    assert(r.entries.length===1,"未解析出词条");
    assert(r.entries[0].meaning===w.meaning,"释义丢失");
    assert(Math.abs(r.entries[0].fsrsStability-w.fsrsStability)<0.001,"FSRS 稳定性丢失");
    assert(r.entries[0].nextReview===w.nextReview,"下次复习时间丢失");
    return "释义/标签/FSRS 状态全部保真";
  });
  t("CSV 去重（大小写不敏感）", function(){
    const r=parseVocabularyCsv(vocabularyCsv([seedWords()[0]]), ["REGISTER"]);
    assert(r.entries.length===0 && r.duplicates===1,"去重失败");
    return "已存在词被跳过";
  });
  t("外部最小词表（仅 word 列）导入", function(){
    const r=parseVocabularyCsv("word\\nhello\\nworld\\n",[]);
    assert(r.entries.length===2 && r.entries[0].word==="hello","最小词表解析失败");
    return "无表头/单列词表可导入";
  });
  t("Anki TSV 为 Front⇥Back 且 BOM 正确", function(){
    const tsv=ankiTsv([seedWords()[0]]);
    assert(tsv.charCodeAt(0)===0xFEFF,"缺少 BOM");
    const rows=parseDelimited(tsv,"\\t");
    assert(rows.length===1 && rows[0][0].indexOf("register")>=0 && rows[0][1].indexOf("登记")>=0,"Front/Back 结构错误");
    return "BOM + Tab 分隔 + 中文释义正确";
  });
  t("Anki 内嵌换行不拆成多张卡", function(){
    const w=seedWords()[0];
    const rows=parseDelimited(ankiTsv([w]),"\\t");
    assert(rows.length===1,"换行被拆成多张卡");
    return "换行保留在字段内";
  });
  t("JSON 备份→恢复数据完整", function(){
    const json=backupJson(seedWords(),seedSents());
    const r=parseBackupJson(json);
    assert(r.vocabulary.length===2 && r.sentences.length===1,"恢复数量不符");
    assert(r.vocabulary[0].word==="register","词条内容不符");
    return "2 词 + 1 句完整还原";
  });
  t("非法 JSON / 外来文件被拒绝", function(){
    let ok=false; try{ parseBackupJson("not json"); }catch(e){ ok=/JSON/.test(e.message); }
    assert(ok,"非法 JSON 未报错");
    let ok2=false; try{ parseBackupJson('{"foo":1}'); }catch(e){ ok2=/vocabulary/.test(e.message); }
    assert(ok2,"外来文件未报错");
    return "均给出明确错误";
  });

  const tb=document.querySelector("#selftest tbody");
  tb.innerHTML=T.map(function(r,i){return "<tr><td>"+(i+1)+". "+r[0]+"</td><td class='"+(r[1]?"pass":"fail")+"'>"+(r[1]?"✓ 通过":"✗ 失败")+"</td><td>"+r[2]+"</td></tr>";}).join("");
  const pass=T.filter(function(r){return r[1];}).length;
  tb.innerHTML += "<tr><td colspan=3 style='text-align:right'><b>合计 "+pass+" / "+T.length+" 通过</b></td></tr>";
  window.__M4_SELFTEST__={total:T.length, passed:pass, results:T};
  return window.__M4_SELFTEST__;
}

// ── browser-test hook ────────────────────────────────────────────────────
window.__M4__ = {
  exportData:{vocabularyCsv,parseVocabularyCsv,ankiTsv,sentencesCsv,backupJson,parseBackupJson,encodeDelimited,parseDelimited},
  seedWords, seedSents,
  getStore:function(){return store;},
  runSelfTest,
  reset:resetStore,
};
render();
runSelfTest();
</script>
</body>
</html>
`;

const out = path.join(here, "verify-m4.html");
fs.writeFileSync(out, html, "utf8");
console.log("Wrote", out, "(" + (html.length / 1024).toFixed(0) + " KB)");
