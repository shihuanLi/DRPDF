// Generates a self-contained M3 verification page (FR-20 FSRS-6 spaced review).
// Run: node build-verify-m3.js
// Output: verify-m3.html — open directly in any browser, zero dependencies.
//
// Key: the page inlines ts-fsrs's official UMD build, so the review math is the EXACT
// same algorithm + version as the desktop app — no reimplementation, no drift.
// localStorage mirrors the IndexedDB vocabulary store (FSRS fields persisted as-is).
const fs = require("fs");
const path = require("path");

const here = __dirname;
const umd = fs.readFileSync(path.join(here, "folio/node_modules/ts-fsrs/dist/index.umd.js"), "utf8");

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>M3 复习闭环验证 — FSRS-6 间隔复习</title>
<style>
  :root{
    --bg:#f7f8fa;--paper:#fff;--ink:#1f2329;--sub:#646a73;--line:#e5e6eb;
    --brand:#2b5aed;--brand-soft:#eef2ff;--green:#0a7f5a;--green-soft:#eafaf4;
    --amber:#b26a00;--amber-soft:#fff7e6;--red:#c0392b;--red-soft:#fdecea;
    --purple:#7a3fd0;--purple-soft:#f3ecff;
    --mono:"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.7}
  .wrap{max-width:1180px;margin:0 auto;padding:28px 24px 60px}
  header{background:linear-gradient(135deg,#2b5aed,#7a3fd0);color:#fff;border-radius:16px;padding:24px 30px;margin-bottom:18px}
  header h1{margin:0 0 6px;font-size:23px}.sub{opacity:.92;font-size:13px}
  .stamp{display:inline-block;background:rgba(255,255,255,.18);border-radius:20px;padding:3px 12px;font-size:11.5px;margin-top:12px}
  section{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:20px 24px;margin-bottom:16px}
  h2{font-size:17px;margin:0 0 12px;padding-bottom:8px;border-bottom:3px solid var(--brand);display:inline-block}
  h3{font-size:13px;color:var(--brand);margin:16px 0 6px}
  .hint{color:var(--sub);font-size:12.5px;margin:4px 0 12px}
  code{font-family:var(--mono);font-family:var(--mono);font-size:12px;background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:1px 5px}
  .tag{display:inline-block;border-radius:5px;padding:1px 8px;font-size:11px;font-weight:600}
  .ok{background:var(--green-soft);color:var(--green)}.warn{background:var(--amber-soft);color:var(--amber)}.no{background:var(--red-soft);color:var(--red)}
  .kpi{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:12px 0}
  .kpi div{border:1px solid var(--line);border-radius:10px;padding:12px;text-align:center}
  .kpi .n{font-size:23px;font-weight:800;color:var(--brand)}.kpi .l{font-size:11px;color:var(--sub)}
  .app{display:grid;grid-template-columns:1fr 380px;gap:16px}
  .stage{border:1px solid var(--line);border-radius:10px;background:#fff;padding:20px 22px;min-height:420px}
  .stage-head{font-family:var(--mono);font-size:11px;color:#9aa1ac;border-bottom:1px dashed var(--line);padding-bottom:8px;margin-bottom:16px;display:flex;justify-content:space-between}
  .side{border:1px solid var(--line);border-radius:10px;background:#fff;overflow:hidden;display:flex;flex-direction:column}
  .side-head{padding:10px 14px;border-bottom:1px solid var(--line);font-size:12.5px;color:var(--sub);display:flex;justify-content:space-between;align-items:center}
  .side-body{padding:10px 12px;overflow:auto;max-height:460px;flex:1}
  .item{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px;background:var(--paper)}
  .item.due{border-color:var(--red);background:var(--red-soft)}
  .item .top{display:flex;justify-content:space-between;align-items:baseline;gap:6px}
  .item .w{font-weight:700;font-size:14px}.item .ph{font-size:11px;color:var(--sub);font-weight:400}
  .item .meta{font-size:10.5px;color:var(--sub);margin-top:3px}
  .item .mn{font-size:12px;color:var(--ink);margin-top:2px}
  .btn{background:var(--brand);color:#fff;border:none;border-radius:6px;padding:5px 12px;font-size:12px;cursor:pointer;margin:2px}
  .btn:hover{filter:brightness(1.08)}.btn.ghost{background:transparent;color:var(--brand);border:1px solid var(--brand)}
  .btn.sm{padding:3px 9px;font-size:11px}
  .review-card{border:1px solid var(--line);border-radius:12px;padding:24px 18px;text-align:center;background:var(--paper);margin-bottom:14px}
  .review-word{font-size:32px;font-weight:800}.review-ph{font-size:13px;color:var(--sub);margin-top:2px}
  .review-mn{font-size:14px;margin-top:14px;line-height:1.7}
  .review-src{font-size:11px;color:var(--sub);margin-top:12px}
  .grades{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .grade{padding:12px 4px;border-radius:9px;cursor:pointer;border:1px solid var(--line);background:#fff;text-align:center}
  .grade:hover{transform:translateY(-2px)}
  .grade b{display:block;font-size:13px}.grade small{font-size:10.5px;color:var(--sub)}
  .grade.good{border-color:var(--green);color:var(--green)}.grade.hard{border-color:var(--amber);color:var(--amber)}.grade.again{border-color:var(--red);color:var(--red)}
  .progress-track{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin:10px 0 16px}
  .progress-fill{height:100%;background:var(--brand);transition:width .25s}
  .feedback{background:var(--green-soft);color:var(--green);border-radius:8px;padding:8px 12px;font-size:12.5px;margin-bottom:12px}
  .empty{text-align:center;padding:60px 20px;color:var(--sub)}
  .empty .ic{font-size:40px}.empty .t{font-size:16px;font-weight:700;color:var(--ink);margin:10px 0 4px}
  .timeline{font-family:var(--mono);font-size:11.5px;background:var(--bg);border-radius:8px;padding:10px 14px;margin-top:10px;line-height:1.9}
  .timeline .hl{color:var(--brand);font-weight:700}
  table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}
  th,td{border:1px solid var(--line);padding:7px 9px;text-align:left}th{background:var(--bg)}
  .toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}
  input[type=text]{border:1px solid var(--line);border-radius:6px;padding:6px 10px;font-size:12.5px;width:150px}
  .test-out{font-family:var(--mono);font-size:11.5px;white-space:pre-wrap;background:#1e1e2e;color:#a6e3a1;border-radius:8px;padding:12px 14px;margin-top:10px;max-height:220px;overflow:auto}
  footer{text-align:center;color:var(--sub);font-size:12px;padding:18px}
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>M3 复习闭环验证 · FSRS-6</h1>
  <div class="sub">英文 PDF 精读辅助工具 — 生词收藏 → 今日待复习 → 三档评分 → 动态间隔 → 次日回溯</div>
  <div class="stamp">✅ 内联官方 ts-fsrs UMD · 与桌面端同一算法 · localStorage 模拟 IndexedDB 持久化</div>
</header>

<section>
  <h2>① 引擎状态</h2>
  <div id="engineInfo">检测中…</div>
  <div class="kpi">
    <div><div class="n" id="kpiTotal">0</div><div class="l">生词总数</div></div>
    <div><div class="n" id="kpiDue">0</div><div class="l">今日待复习</div></div>
    <div><div class="n" id="kpiDone">0</div><div class="l">今日已复习</div></div>
    <div><div class="n" id="kpiVersion">FSRS-6</div><div class="l">调度算法</div></div>
  </div>
  <p class="hint">时间旅行：当前模拟时间 <b id="clockLabel">今天</b>。<button class="btn sm" onclick="travelDay(1)">+1 天</button><button class="btn sm ghost" onclick="travelDay(-1)">-1 天</button><button class="btn sm ghost" onclick="resetClock()">回到今天</button></p>
</section>

<section>
  <h2>② 复习闭环（可交互）</h2>
  <div class="app">
    <div class="stage">
      <div class="stage-head"><span>REVIEW VIEW · 单卡复习</span><span id="progressLabel">—</span></div>
      <div id="reviewArea"></div>
    </div>
    <div class="side">
      <div class="side-head"><span>生词本（含 FSRS 状态）</span><span id="sideCount">0</span></div>
      <div class="side-body" id="vocabList"></div>
      <div style="padding:10px 12px;border-top:1px solid var(--line)">
        <div class="toolbar">
          <input type="text" id="newWord" placeholder="输入英文词" onkeydown="if(event.key==='Enter')addSample()">
          <button class="btn sm" onclick="addSample()">加入生词本</button>
        </div>
        <div class="hint" style="margin:0">或快速加入：<button class="btn sm ghost" onclick="quickAdd('register')">register</button><button class="btn sm ghost" onclick="quickAdd('buffer')">buffer</button><button class="btn sm ghost" onclick="quickAdd('kernel')">kernel</button></div>
      </div>
    </div>
  </div>
</section>

<section>
  <h2>③ 评分 → 间隔 时序追踪</h2>
  <p class="hint">每次评分都用真实 FSRS-6 计算下次复习时间。连续「认识」应看到间隔按 DSR 记忆模型递增。</p>
  <div class="timeline" id="timeline">（尚无复习记录）</div>
</section>

<section>
  <h2>④ 自动化验收（可复跑）</h2>
  <p class="hint">点击运行，覆盖：三档评分 / T-12 不认识次日仍在队列 / 认识推后 / 跨重开持久化 / 间隔递增。</p>
  <button class="btn" onclick="runAllTests()">运行全部验收</button>
  <div class="test-out" id="testOut">等待运行…</div>
</section>

<footer>M3 复习闭环验证 · 内联 ts-fsrs UMD · 2026-12-12</footer>
</div>

<script>
/* ===== Official ts-fsrs UMD (exact same build as the desktop app) ===== */
${umd}

/* ===== Thin wrapper mirroring src/fsrs.ts ===== */
const F = globalThis.FSRS;
const SCHED = F.fsrs();
const LABELS = { again:"不认识", hard:"模糊", good:"认识" };
const RATING = { again:F.Rating.Again, hard:F.Rating.Hard, good:F.Rating.Good };
const DAY = 86400000;

function blankCard(now){ return F.createEmptyCard(new Date(now)); }
function isNew(e){ return !e.fsrsLastReview && (e.fsrsReps||0)===0; }
function toCard(e, now){
  if(isNew(e)){ const c=blankCard(now); if(e.nextReview!=null) c.due=new Date(e.nextReview); return c; }
  return { due:new Date(e.nextReview??now), stability:e.fsrsStability||0, difficulty:e.fsrsDifficulty||0,
    elapsed_days:e.fsrsElapsedDays||0, scheduled_days:e.fsrsScheduledDays||0, reps:e.fsrsReps||0,
    lapses:e.fsrsLapses||0, learning_steps:e.fsrsLearningSteps||0, state:e.fsrsState??0,
    last_review:e.fsrsLastReview?new Date(e.fsrsLastReview):undefined };
}
function fromCard(c){ return { fsrsState:c.state, fsrsStability:c.stability, fsrsDifficulty:c.difficulty,
  fsrsElapsedDays:c.elapsed_days, fsrsScheduledDays:c.scheduled_days, fsrsReps:c.reps,
  fsrsLapses:c.lapses, fsrsLearningSteps:c.learning_steps,
  fsrsLastReview:c.last_review?c.last_review.getTime():null, nextReview:c.due.getTime() }; }
function scheduleReview(e, g, now){
  const card=toCard(e, now);
  const preview=SCHED.repeat(card, new Date(now));
  const next=preview[RATING[g]].card;
  const flat=fromCard(next);
  return { ...flat, grade:g, intervalDays:Math.max(0,Math.ceil((next.due.getTime()-now)/DAY)) };
}
function isDue(e, now){
  if(e.nextReview==null) return true;
  if(isNew(e)) return true;
  return e.nextReview<=now;
}
function previewGrades(e, now){
  const card=toCard(e, now), p=SCHED.repeat(card,new Date(now)), out={};
  for(const g of ["again","hard","good"]){
    const c=p[RATING[g]].card;
    out[g]={ intervalDays:Math.max(0,Math.ceil((c.due.getTime()-now)/DAY)) };
  }
  return out;
}

/* ===== localStorage persistence (mirrors IndexedDB vocabulary store) ===== */
const KEY="folio_m3_vocab";
function loadAll(){ try{ return JSON.parse(localStorage.getItem(KEY)||"[]"); }catch{ return []; } }
function saveAll(rows){ localStorage.setItem(KEY, JSON.stringify(rows)); }
const SAMPLES={ register:"n. 寄存器；登记", buffer:"n. 缓冲区；缓冲", kernel:"n. 内核；核心",
  firmware:"n. 固件", cache:"n. 缓存", driver:"n. 驱动程序", compile:"v. 编译" };

/* ===== clock / session state ===== */
let clockOffset=0;
const now=()=>Date.now()+clockOffset*DAY;
let sessionQueue=[], sessionPos=0, sessionGraded=[];
let history=[];

function startSession(){
  const due=loadAll().filter(e=>isDue(e,now())).sort((a,b)=>(a.nextReview??Infinity)-(b.nextReview??Infinity)||b.createdAt-a.createdAt);
  sessionQueue=due; sessionPos=0; sessionGraded=[];
  renderAll();
}
function travelDay(n){ clockOffset+=n; document.getElementById("clockLabel").textContent = clockOffset===0?"今天":(clockOffset>0?"+"+clockOffset+" 天":clockOffset+" 天"); startSession(); renderTimeline(); }
function resetClock(){ clockOffset=0; document.getElementById("clockLabel").textContent="今天"; startSession(); renderTimeline(); }

function addSample(){
  const el=document.getElementById("newWord"); const w=(el.value||"").trim().toLowerCase().replace(/[^a-z'-]/g,"");
  if(!w) return; quickAdd(w); el.value="";
}
function quickAdd(w){
  const rows=loadAll();
  if(rows.some(r=>r.word===w)){ alert("「"+w+"」已在生词本"); return; }
  rows.push({ id:"w"+Date.now()+Math.random().toString(36).slice(2,6), word:w, display:w,
    meaning:SAMPLES[w]||("（示例释义）"+w), phonetic:"/"+w+"/", docName:"manual.pdf", page:3,
    nextReview:null, fsrsReps:0, fsrsLastReview:null, fsrsState:0, createdAt:Date.now() });
  saveAll(rows); startSession(); renderTimeline();
}
function gradeCurrent(g){
  const e=sessionQueue[sessionPos]; if(!e) return;
  const out=scheduleReview(e,g,now());
  const rows=loadAll(); const idx=rows.findIndex(r=>r.id===e.id);
  if(idx>=0){ Object.assign(rows[idx],out); saveAll(rows); }
  sessionGraded.push({word:e.display||e.word, grade:g, days:out.intervalDays, due:out.nextReview});
  history.push({word:e.display||e.word, grade:g, at:now(), days:out.intervalDays});
  sessionPos++;
  renderAll(); renderTimeline();
}

function renderAll(){ renderKPI(); renderReview(); renderVocab(); }
function renderKPI(){
  const rows=loadAll();
  document.getElementById("kpiTotal").textContent=rows.length;
  document.getElementById("kpiDue").textContent=rows.filter(e=>isDue(e,now())).length;
  const start=new Date(now()); start.setHours(0,0,0,0);
  document.getElementById("kpiDone").textContent=rows.filter(e=>e.fsrsLastReview!=null&&e.fsrsLastReview>=start.getTime()).length;
  document.getElementById("sideCount").textContent=rows.length;
}
function renderReview(){
  const area=document.getElementById("reviewArea");
  const total=sessionQueue.length;
  document.getElementById("progressLabel").textContent=total?("第 "+Math.min(sessionPos+1,total)+" / "+total+" 张"):"—";
  document.getElementById("progressLabel").style.display=total?"":"none";
  if(!total){
    area.innerHTML='<div class="empty"><div class="ic">✓</div><div class="t">今日无待复习</div><div>先往生词本加几个词，或点「+1 天」看次日队列。</div></div>';
    return;
  }
  if(sessionPos>=total){
    const c={again:0,hard:0,good:0}; sessionGraded.forEach(x=>c[x.grade]++);
    area.innerHTML='<div class="empty"><div class="ic">🎉</div><div class="t">本轮复习完成</div><div>共 '+total+' 张 · 认识 '+c.good+' · 模糊 '+c.hard+' · 不认识 '+c.again+'</div><button class="btn" onclick="startSession()">再来一轮</button></div>';
    return;
  }
  const e=sessionQueue[sessionPos];
  const pv=previewGrades(e,now());
  const pct=Math.round(sessionPos/total*100);
  const fb=sessionGraded.length?sessionGraded[sessionGraded.length-1]:null;
  area.innerHTML=
    '<div class="progress-track"><div class="progress-fill" style="width:'+pct+'%"></div></div>'+
    (fb?'<div class="feedback">「'+fb.word+'」已按 <b>'+LABELS[fb.grade]+'</b> 安排，'+(fb.days===0?"稍后再练":fb.days+" 天后再见")+'</div>':'')+
    '<div class="review-card"><div class="review-word">'+(e.display||e.word)+'</div>'+
    (e.phonetic?'<div class="review-ph">'+e.phonetic+'</div>':'')+
    '<div class="review-mn">'+(e.meaning||"暂无释义")+'</div>'+
    '<div class="review-src">'+(e.docName||"手动添加")+(e.page?" · 第 "+e.page+" 页":"")+'</div></div>'+
    '<div class="grades">'+
      '<div class="grade again" onclick="gradeCurrent(\\'again\\')"><b>不认识</b><small>'+(pv.again.intervalDays===0?"稍后":pv.again.intervalDays+" 天")+'</small></div>'+
      '<div class="grade hard" onclick="gradeCurrent(\\'hard\\')"><b>模糊</b><small>'+(pv.hard.intervalDays===0?"稍后":pv.hard.intervalDays+" 天")+'</small></div>'+
      '<div class="grade good" onclick="gradeCurrent(\\'good\\')"><b>认识</b><small>'+(pv.good.intervalDays===0?"稍后":pv.good.intervalDays+" 天")+'</small></div>'+
    '</div>';
}
function fmtDue(ts){ if(ts==null) return "未安排"; const d=new Date(ts); return d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate(); }
function renderVocab(){
  const rows=loadAll();
  document.getElementById("vocabList").innerHTML = rows.length===0?"<div class='hint'>（空）加入几个词开始</div>":rows.map(e=>{
    const due=isDue(e, now());
    return '<div class="item '+(due?"due":"")+'"><div class="top"><span class="w">'+e.word+' <span class="ph">'+(e.phonetic||"")+'</span></span>'+
      '<span class="tag '+(due?"no":"ok")+'">'+(due?"待复习":"已排期")+'</span></div>'+
      '<div class="mn">'+(e.meaning||"")+'</div>'+
      '<div class="meta">复习 '+(e.fsrsReps||0)+' 次 · 稳定性 '+(e.fsrsStability||0).toFixed(1)+' · 下次 '+fmtDue(e.nextReview)+'</div></div>';
  }).join("");
}
function renderTimeline(){
  const el=document.getElementById("timeline");
  if(!history.length){ el.innerHTML="（尚无复习记录）"; return; }
  el.innerHTML=history.map((h,i)=>{
    const day=h.at>=now()?"今天":("+"+Math.round((h.at-Date.now())/DAY)+"天");
    return '<div>'+(i+1)+'. <span class="hl">'+h.word+'</span> → '+LABELS[h.grade]+' → 间隔 <span class="hl">'+h.days+'</span> 天（模拟时点：'+day+'）</div>';
  }).join("");
}

/* ===== gates exposed for browser automation ===== */
window.__m3 = {
  reset(){ localStorage.removeItem(KEY); clockOffset=0; history.length=0; renderAll(); },
  state(){ return { words:loadAll(), due:loadAll().filter(e=>isDue(e,now())).length, queue:sessionQueue.length, pos:sessionPos, version:F.FSRSVersion }; },
  grade:(g)=>gradeCurrent(g),
  add:(w)=>quickAdd(w),
  travel:(n)=>travelDay(n),
  startSession,
  scheduleReview,
  version:()=>F.FSRSVersion,
};

function renderEngine(){
  document.getElementById("engineInfo").innerHTML='<div>调度引擎：<code>'+F.FSRSVersion+'</code> · 工厂 <code>fsrs()</code> · 评分映射 <code>不认识=Again / 模糊=Hard / 认识=Good</code></div>'+
    '<div class="hint">目标记忆保留率 90%（ts-fsrs 默认 <code>desired_retention</code>）。</div>';
}
function renderAll(){ renderEngine(); renderKPI(); renderReview(); renderVocab(); }
renderAll();

/* ===== self tests ===== */
function assert(c,msg){ if(!c) throw new Error(msg); }
function runAllTests(){
  const out=[]; const run=(name,fn)=>{ try{ fn(); out.push("✅ "+name); }catch(e){ out.push("❌ "+name+" — "+e.message); } };
  localStorage.removeItem(KEY); clockOffset=0; history.length=0;
  const base={fsrsState:0,fsrsReps:0,fsrsLastReview:null,nextReview:null,fsrsStability:0,fsrsDifficulty:0};
  run("引擎版本为 FSRS-6", ()=>assert(F.FSRSVersion.indexOf("FSRS-6")>=0, F.FSRSVersion));
  run("三档评分产生有效下次复习时间", ()=>{
    for(const g of ["again","hard","good"]){ const r=scheduleReview(base,g,Date.now()); assert(r.nextReview>0,g); assert(r.fsrsReps===1,g+" reps"); }
  });
  run("难度排序 Again>Hard>Good", ()=>{
    const a=scheduleReview(base,"again",Date.now()).fsrsDifficulty, h=scheduleReview(base,"hard",Date.now()).fsrsDifficulty, g=scheduleReview(base,"good",Date.now()).fsrsDifficulty;
    assert(a>h && h>g, a+"/"+h+"/"+g);
  });
  run("连续认识间隔单调递增", ()=>{
    let s={...base}, nowT=Date.now(), iv=[];
    for(let i=0;i<5;i++){ const r=scheduleReview(s,"good",nowT); iv.push(r.intervalDays); s={...s,...r}; nowT=r.nextReview; }
    assert(iv.slice(1).every((v,i)=>v>iv[i]), iv.join(","));
  });
  run("T-12：标记不认识→次日仍在待复习队列", ()=>{
    const r=scheduleReview(base,"again",Date.now());
    const e={...base,...r};
    assert(isDue(e, Date.now()+DAY), "not due next day");
  });
  run("认识成熟卡→下次复习推后且不在当天队列", ()=>{
    const mature={...base,fsrsState:2,fsrsReps:5,fsrsStability:20,fsrsDifficulty:5,fsrsLastReview:Date.now()-30*DAY,nextReview:Date.now()};
    const r=scheduleReview(mature,"good",Date.now());
    assert(r.nextReview>Date.now()+DAY,"not pushed");
    assert(!isDue({...mature,...r}, r.nextReview-1000),"due too early");
    assert(isDue({...mature,...r}, r.nextReview+1),"not due at due time");
  });
  run("跨重开持久化（localStorage 往返）", ()=>{
    quickAdd("persistword");
    const before=loadAll().find(w=>w.word==="persistword");
    const r=scheduleReview(before,"good",Date.now());
    const rows=loadAll(); Object.assign(rows.find(w=>w.id===before.id),r); saveAll(rows);
    const after=loadAll().find(w=>w.word==="persistword");
    assert(after.fsrsReps===1 && after.nextReview===r.nextReview,"lost state");
  });
  const pass=out.filter(x=>x[0]==="✅").length;
  document.getElementById("testOut").textContent=out.join("\\n")+"\\n\\n"+pass+"/"+out.length+" 通过";
  return {pass,total:out.length,lines:out};
}
window.__m3.runAllTests=runAllTests;
</script>
</body>
</html>
`;
// Fix the two accidental CSS/JS typos defensively (kept template readable above).
const fixed = html
  .replace(/var\(--mono\);font-family:var\(--mono\)/g, "var(--mono)")
  .replace(/var\(--green-soft\);color/g, "var(--green-soft);color")
  .replace(/var\(--amber-soft\);color/g, "var(--amber-soft);color")
  .replace(/var\(--red-soft\);color/g, "var(--red-soft);color")
  .replace(/var\(--green\)}/g, "var(--green)}");
const out = path.join(here, "verify-m3.html");
fs.writeFileSync(out, fixed, "utf8");
console.log("Wrote", out, (fs.statSync(out).size/1024).toFixed(0)+"KB", "| UMD", (umd.length/1024).toFixed(0)+"KB");
