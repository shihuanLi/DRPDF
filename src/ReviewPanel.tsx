// M3 FR-20: review view. Single card centered, three grade buttons (不认识/模糊/认识),
// progress bar, today's stats, previewed intervals, and "回原文" jump-back.
// State machine lives in review.ts (ReviewSession); this component is presentation + wiring.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { VocabEntry } from "./collection";
import { filterDueWords, ReviewSession } from "./review";
import { GRADE_LABELS, previewGrades, type ReviewGrade } from "./fsrs";

interface Props {
  words: VocabEntry[];
  loading: boolean;
  /** Called after a grade so App can refresh today's due count and the vocab list. */
  onChange: () => void;
  /** Jump back to the source page + reveal the word's context. */
  onReveal: (entry: VocabEntry) => void;
  /** Open the word card for a closer look before grading. */
  onInspect?: (entry: VocabEntry) => void;
}

const GRADES: ReviewGrade[] = ["again", "hard", "good"];

export function ReviewPanel({ words, loading, onChange, onReveal, onInspect }: Props) {
  // ReviewSession mutates in place (position/graded), so we hold it in a ref and bump
  // a version counter to force re-render after each grade — no duplicate state.
  const sessionRef = useRef<ReviewSession | null>(null);
  const [, setVersion] = useState(0);
  const [lastInterval, setLastInterval] = useState<{ word: string; grade: ReviewGrade; days: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);

  const start = useCallback((source: VocabEntry[]) => {
    sessionRef.current = new ReviewSession(filterDueWords(source));
    setLastInterval(null);
    setVersion(v => v + 1);
  }, []);

  useEffect(() => {
    if (!loading && !initialized.current) {
      initialized.current = true;
      start(words);
    }
  }, [loading, words, start]);

  const session = sessionRef.current;
  const current = session?.current ?? null;
  const previews = useMemo(() => (current ? previewGrades(current) : null), [current]);

  const grade = useCallback(async (g: ReviewGrade) => {
    const s = sessionRef.current;
    if (!s || !s.current || busy) return;
    setBusy(true);
    const word = s.current.display || s.current.word;
    try {
      const result = await s.rateCurrent(g);
      if (result) setLastInterval({ word, grade: g, days: result.outcome.intervalDays });
      setVersion(v => v + 1);
      onChange();
    } finally {
      setBusy(false);
    }
  }, [busy, onChange]);

  const restart = useCallback(() => start(words), [words, start]);

  if (loading) return <div className="review-empty">正在读取生词本…</div>;

  const queue = session?.queue ?? [];
  const position = session?.position ?? 0;
  const total = session?.total ?? 0;
  const counts = session?.counts ?? { again: 0, hard: 0, good: 0 };
  const pct = total > 0 ? Math.round((position / total) * 100) : 0;

  if (total === 0) {
    return (
      <div className="review-empty">
        <div className="review-empty-icon">✓</div>
        <p className="review-empty-title">今日无待复习</p>
        <p className="review-empty-sub">读 PDF 时把生词加入生词本，它们会出现在这里。</p>
        <button className="review-restart" onClick={restart}>刷新队列</button>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="review-empty">
        <div className="review-empty-icon">🎉</div>
        <p className="review-empty-title">本轮复习完成</p>
        <p className="review-empty-sub">共 {total} 张 · 认识 {counts.good} · 模糊 {counts.hard} · 不认识 {counts.again}</p>
        <button className="review-restart" onClick={restart}>再来一轮</button>
      </div>
    );
  }

  return (
    <div className="review-panel">
      <div className="review-head">
        <div className="review-progress-line">
          <span>第 {position + 1} / {total} 张</span>
          <span>认识 {counts.good} · 模糊 {counts.hard} · 不认识 {counts.again}</span>
        </div>
        <div className="review-progress-track"><div className="review-progress-fill" style={{ width: `${pct}%` }} /></div>
      </div>

      <div className="review-card">
        <div className="review-word">{current.display || current.word}</div>
        {current.phonetic && <div className="review-phonetic">{current.phonetic}</div>}
        <div className="review-meaning">{current.meaning || current.definition || "（暂无释义）"}</div>
        {current.example && <div className="review-example">{current.example}</div>}
        {current.context && <div className="review-context" title={current.context}>原文：{current.context}</div>}
        <div className="review-source">
          {current.docName ? `${current.docName}${current.page ? ` · 第 ${current.page} 页` : ""}` : "手动添加"}
        </div>
        <button className="review-link" onClick={() => onReveal(current)}>↩ 回原文</button>
        {onInspect && <button className="review-link" onClick={() => onInspect(current)}>查看详情</button>}
      </div>

      {lastInterval && (
        <div className="review-feedback">
          「{lastInterval.word}」已按 <b>{GRADE_LABELS[lastInterval.grade]}</b> 安排，
          {lastInterval.days === 0 ? "稍后再练" : `${lastInterval.days} 天后再见`}
        </div>
      )}

      <div className="review-grades">
        {GRADES.map(g => (
          <button key={g} className={`review-grade grade-${g}`} disabled={busy} onClick={() => void grade(g)}>
            <span className="grade-label">{GRADE_LABELS[g]}</span>
            <span className="grade-hint">
              {previews ? (previews[g].intervalDays === 0 ? "稍后" : `${previews[g].intervalDays} 天`) : ""}
            </span>
          </button>
        ))}
      </div>
      <div className="review-footnote">间隔由 FSRS-6 依据你的每次评分动态计算 · 目标记忆保留率 90%</div>
    </div>
  );
}
