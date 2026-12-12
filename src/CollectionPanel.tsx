// M2: vocabulary and sentence collection panels, injected into the Folio sidebar.
// Reuses the notes-panel visual language so the new tabs feel native to the reader.

import { useEffect, useMemo, useState } from "react";
import { Icon } from "./icons";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import type { VocabEntry, SentenceEntry } from "./collection";

/** Two-step delete to prevent accidental removal (UX audit): first click arms, second confirms. */
function ConfirmDelete({ onConfirm, label }: { onConfirm: () => void; label: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 3000);
    return () => window.clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={"pill-btn confirm-delete" + (armed ? " armed" : "")}
      onClick={(e) => { e.stopPropagation(); if (armed) { onConfirm(); setArmed(false); } else setArmed(true); }}
      title={armed ? "再点一次确认删除" : `删除${label}`}
      aria-label={armed ? "确认删除" : `删除${label}`}
    >
      {armed ? "确认?" : <Icon name="trash" size={14} />}
    </button>
  );
}

interface VocabProps {
  words: VocabEntry[];
  loading: boolean;
  onRemove: (id: string) => void;
  onReveal: (entry: VocabEntry) => void;
  onExportCsv: () => void;
  onExportAnki: () => void;
  onImportCsv: () => void;
}

export function VocabularyPanel({ words, loading, onRemove, onReveal, onExportCsv, onExportAnki, onImportCsv }: VocabProps) {
  const [query, setQuery] = useState("");
  const [docFilter, setDocFilter] = useState("");
  const docs = useMemo(() => [...new Set(words.map(w => w.docName).filter(Boolean))], [words]);
  const visible = words.filter(w =>
    (!docFilter || w.docName === docFilter) &&
    (!query || `${w.word} ${w.meaning} ${w.context}`.toLowerCase().includes(query.toLowerCase())));
  const moreItems: MoreItem[] = [
    { kind: "action", icon: "file", label: "导出 CSV（全部字段）", disabled: !words.length, onSelect: onExportCsv },
    { kind: "action", icon: "download", label: "导出 Anki 卡片（TSV）", disabled: !words.length, onSelect: onExportAnki },
    { kind: "divider" },
    { kind: "action", icon: "plus", label: "从 CSV 导入生词…", onSelect: onImportCsv },
  ];

  return (
    <div className="notes-panel collection-panel">
      <div className="notes-head">
        <span>{words.length ? `${words.length} 个生词` : "生词本"}</span>
        <MoreMenu label="导入/导出" items={moreItems} />
      </div>
      <input className="collection-search" placeholder="搜索单词 / 释义 / 上下文…" value={query}
        onChange={e => setQuery(e.target.value)} aria-label="搜索生词" />
      {docs.length > 1 && (
        <select className="collection-filter" value={docFilter} onChange={e => setDocFilter(e.target.value)} aria-label="按文档筛选">
          <option value="">全部文档</option>
          {docs.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      )}
      {loading ? (
        <div className="notes-empty"><p>载入中…</p></div>
      ) : visible.length === 0 ? (
        <div className="notes-empty">
          <Icon name="book" size={22} />
          <p>{words.length ? "没有匹配的生词。" : "点词后选择「加入生词本」，收藏的词会出现在这里。"}</p>
        </div>
      ) : (
        <ul className="mark-list">
          {visible.map(w => (
            <li className="mark-card vocab-card" key={w.id}>
              <button className="mark-quote" onClick={() => onReveal(w)} title="跳回原文" disabled={!w.docId || !w.page}>
                <strong>{w.display || w.word}</strong>
                {w.phonetic && <span className="vocab-ph">/{w.phonetic}/</span>}
                {w.page > 0 && <span className="mark-page">p. {w.page}</span>}
              </button>
              <div className="vocab-meaning" title={w.meaning || w.definition || "无释义"}>{w.meaning || w.definition || "无释义"}</div>
              {w.context && <div className="vocab-context" title={w.context}>{w.context}</div>}
              <div className="mark-actions">
                <ConfirmDelete label="生词" onConfirm={() => onRemove(w.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="notes-foot">本地保存 · 断网可用 · 重复词只保留一条</p>
    </div>
  );
}

interface SentenceProps {
  sentences: SentenceEntry[];
  loading: boolean;
  onRemove: (id: string) => void;
  onReveal: (entry: SentenceEntry) => void;
  onExportCsv: () => void;
}

export function SentencesPanel({ sentences, loading, onRemove, onReveal, onExportCsv }: SentenceProps) {
  const [query, setQuery] = useState("");
  const [docFilter, setDocFilter] = useState("");
  const docs = useMemo(() => [...new Set(sentences.map(s => s.docName).filter(Boolean))], [sentences]);
  const visible = sentences.filter(s =>
    (!docFilter || s.docName === docFilter) &&
    (!query || `${s.sourceText} ${s.translation}`.toLowerCase().includes(query.toLowerCase())));
  const moreItems: MoreItem[] = [
    { kind: "action", icon: "file", label: "导出 CSV", disabled: !sentences.length, onSelect: onExportCsv },
  ];

  return (
    <div className="notes-panel collection-panel">
      <div className="notes-head">
        <span>{sentences.length ? `${sentences.length} 个收藏句` : "句库"}</span>
        <MoreMenu label="导入/导出" items={moreItems} />
      </div>
      <input className="collection-search" placeholder="搜索原句 / 译文…" value={query}
        onChange={e => setQuery(e.target.value)} aria-label="搜索句库" />
      {docs.length > 1 && (
        <select className="collection-filter" value={docFilter} onChange={e => setDocFilter(e.target.value)} aria-label="按文档筛选">
          <option value="">全部文档</option>
          {docs.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      )}
      {loading ? (
        <div className="notes-empty"><p>载入中…</p></div>
      ) : visible.length === 0 ? (
        <div className="notes-empty">
          <Icon name="book" size={22} />
          <p>{sentences.length ? "没有匹配的句子。" : "划选句子后选择「存句库」，原句、译文与出处会保存在这里。"}</p>
        </div>
      ) : (
        <ul className="mark-list">
          {visible.map(s => (
            <li className="mark-card sentence-list-card" key={s.id}>
              <button className="mark-quote" onClick={() => onReveal(s)} title="跳回原文" disabled={!s.docId || !s.page}>
                {s.sourceText}
                {s.page > 0 && <span className="mark-page">p. {s.page}</span>}
              </button>
              <div className="vocab-meaning">{s.translation || "无译文"}</div>
              {s.words.length > 0 && <div className="vocab-context">关联生词：{s.words.join(" · ")}</div>}
              <div className="mark-actions">
                <ConfirmDelete label="句子" onConfirm={() => onRemove(s.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="notes-foot">离线逐词释义 · 点击句子跳回原文页码</p>
    </div>
  );
}
