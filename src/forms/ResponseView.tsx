// A QuestionnaireResponse shown read-only as a readable page: sections become headings,
// repeating sections numbered sub-sections, questions a definition list. Long-text answers are
// rendered as Markdown, so a response can serve as a content page (e.g. a connectathon track page).
import React from "react";
import { Markdown } from "../markdown";
import { answerText, childItems, formTitle, isQuestion, valueKeyOf, type Answer, type QItem, type QRItem, type Questionnaire, type QuestionnaireResponse } from "./model";

export interface ResponseViewProps {
  response: QuestionnaireResponse;
  /** The form version the response answers; without it the response's own item texts are used. */
  questionnaire?: Questionnaire;
  /** Show the form title and who answered when (default true). */
  showHeader?: boolean;
  /** With the header, also the title (default true; false when the page shows it). */
  showTitle?: boolean;
  /** List questions nobody answered, as "Not answered" (default false: they are left out). */
  showUnanswered?: boolean;
  /** Show the form's text blocks (instructions) too (default false). */
  showDisplay?: boolean;
  /** Render long-text answers as Markdown (default true). */
  markdown?: boolean;
  /** Heading level for top-level sections (default 2). */
  headingLevel?: 2 | 3 | 4;
  /** Name for the author (e.g. from the people store); defaults to author.display, the id, or "Anonymous". */
  authorName?: string;
  className?: string;
}

const STATUS: Record<string, string> = { "in-progress": "Draft", completed: "Submitted", amended: "Amended", "entered-in-error": "Entered in error", stopped: "Stopped" };

export function ResponseView(p: ResponseViewProps) {
  const { response: qr, questionnaire: q, showHeader = true, headingLevel = 2 } = p;
  const who = p.authorName ?? qr.author?.display ?? qr.author?.reference?.split("/").pop() ?? "Anonymous";
  const when = qr.authored ? new Date(qr.authored).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : undefined;
  const body = q ? <DefItems defs={q.item} items={qr.item} level={headingLevel} p={p} /> : <RawItems items={qr.item} level={headingLevel} p={p} />;
  return (
    <article className={`rv ${p.className ?? ""}`}>
      {showHeader && (
        <header className="rv-head">
          {p.showTitle !== false && <h1 className="rv-title">{q ? formTitle(q) : "Response"}</h1>}
          <p className="muted small rv-meta">{STATUS[qr.status] ?? qr.status} by {who}{when ? ` · ${when}` : ""}{q?.version ? ` · form version ${q.version}` : ""}</p>
        </header>
      )}
      {body}
    </article>
  );
}

const H = ({ level, children, className }: { level: number; children: React.ReactNode; className?: string }) =>
  React.createElement(`h${Math.min(level, 6)}`, { className }, children);

/** Walk the form's items in order, pairing each with the response items that answer it. */
function DefItems({ defs, items, level, p }: { defs?: QItem[]; items?: QRItem[]; level: number; p: ResponseViewProps }) {
  const used = new Set<QRItem>();
  const rows: React.ReactNode[] = [];
  let list: React.ReactNode[] = [];
  const flush = () => { if (list.length) { rows.push(<dl className="rv-list" key={`dl${rows.length}`}>{list}</dl>); list = []; } };
  for (const d of defs || []) {
    const matches = (items || []).filter((x) => x.linkId === d.linkId);
    matches.forEach((m) => used.add(m));
    if (d.type === "display") {
      if (p.showDisplay && d.text) { flush(); rows.push(<div className="rv-display" key={d.linkId}><Markdown text={d.text} /></div>); }
      continue;
    }
    if (d.type === "group") {
      if (!matches.length && !p.showUnanswered) continue;
      flush();
      rows.push(
        <section className="rv-section" key={d.linkId}>
          {d.text && <H level={level}>{d.text}</H>}
          {d.repeats && matches.length > 1
            ? matches.map((m, n) => (
              <section className="rv-instance" key={n}>
                <H level={level + 1} className="rv-instance-h">{d.text ?? "Entry"} {n + 1}</H>
                <DefItems defs={d.item} items={m.item} level={level + 2} p={p} />
              </section>))
            : <DefItems defs={d.item} items={matches[0]?.item} level={level + 1} p={p} />}
        </section>,
      );
      continue;
    }
    const answers = matches.flatMap((m) => m.answer || []);
    if (!answers.length && !p.showUnanswered) continue;
    const nested = matches.flatMap((m) => [...(m.item || []), ...(m.answer || []).flatMap((a) => a.item || [])]);
    list.push(
      <div className="rv-q" key={d.linkId}>
        <dt>{d.text ?? d.linkId}</dt>
        <dd>{answers.length ? <Answers answers={answers} item={d} p={p} /> : <span className="muted">Not answered</span>}</dd>
      </div>,
    );
    if (isQuestion(d) && childItems(d).length && nested.length) { flush(); rows.push(<div className="rv-nested" key={`${d.linkId}-n`}><DefItems defs={childItems(d)} items={nested} level={level + 1} p={p} /></div>); }
  }
  flush();
  // Answers to questions this version of the form doesn't have (shouldn't happen, but don't hide data).
  const extra = (items || []).filter((x) => !used.has(x));
  if (extra.length) rows.push(<RawItems key="extra" items={extra} level={level} p={p} />);
  return <>{rows}</>;
}

function RawItems({ items, level, p }: { items?: QRItem[]; level: number; p: ResponseViewProps }) {
  return (
    <>
      {(items || []).map((i, n) => (i.answer?.length ? (
        <dl className="rv-list" key={n}>
          <div className="rv-q"><dt>{i.text ?? i.linkId}</dt><dd><Answers answers={i.answer} p={p} /></dd></div>
          {i.answer.some((a) => a.item?.length) && <RawItems items={i.answer.flatMap((a) => a.item || [])} level={level + 1} p={p} />}
        </dl>
      ) : (
        <section className="rv-section" key={n}>{i.text && <H level={level}>{i.text}</H>}<RawItems items={i.item} level={level + 1} p={p} /></section>
      )))}
    </>
  );
}

function AnswerValue({ a, item, p }: { a: Answer; item?: QItem; p: ResponseViewProps }) {
  const k = valueKeyOf(a);
  const text = answerText(a);
  if (k === "valueUri" || (k === "valueString" && /^https?:\/\/\S+$/.test(text))) return <a href={text} target="_blank" rel="noreferrer">{text}</a>;
  if (k === "valueDate") return <>{new Date(`${text}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" })}</>;
  if (k === "valueDateTime") return <>{new Date(text).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</>;
  if (k === "valueString" && (item?.type === "text" || text.includes("\n")) && p.markdown !== false) return <Markdown className="rv-md" text={text} />;
  return <>{text}</>;
}

function Answers({ answers, item, p }: { answers: Answer[]; item?: QItem; p: ResponseViewProps }) {
  const clean = answers.map(({ item: _i, ...a }) => a as Answer);
  if (clean.length === 1) return <AnswerValue a={clean[0]} item={item} p={p} />;
  return <ul className="rv-answers">{clean.map((a, n) => <li key={n}><AnswerValue a={a} item={item} p={p} /></li>)}</ul>;
}
