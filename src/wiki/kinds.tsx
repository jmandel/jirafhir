// Wiki pages in the kind registry (src/kinds.tsx): comments, history, links, the FHIR view and the
// agent menu work for a page as for any other kind.
import React from "react";
import { registerKind, type Change, type FieldRow, type Kind } from "../kinds";
import { getState } from "../store";
import { Icon } from "../ui";
import { EXT_PAGE, compositionToPage, isDraft, isPageResource, sectionsToMarkdown, type Page } from "./model";
import { pageHref } from "./api";

const show = (v: any) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? "—" : typeof v === "string" ? v : JSON.stringify(v));
const spaceKeyOf = (p: Page) => (p.space ? getState().spaces.find((s) => s.id === p.space)?.key : undefined);

function pageRows(p: Page, c: any): FieldRow[] {
  const ext = (url: string) => (c.extension || []).find((e: any) => e.url === url);
  const rows: [string, string, string][] = [
    ["Title", "Composition.title", show(c.title)],
    ["Kind", "Composition.type (wiki-page or wiki-template), category (home)", [p.type, p.home ? "home" : ""].filter(Boolean).join(", ")],
    ["Space", "Composition.subject", show(c.subject?.reference)],
    ["Status", "Composition.status (final, amended; drafts preliminary)", show(c.status)],
    ["Sections", "Composition.section (title, code, extension: section-markdown, text)", `${(c.section || []).length} sections`],
    ["Authors", "Composition.author", show((c.author || []).map((a: any) => a.reference))],
    ["Published by", "Composition.attester (mode official)", show(c.attester?.[0]?.party?.reference)],
    ["Date", "Composition.date", show(c.date)],
    ["Parent page", "extension: parent-page", show(ext(EXT_PAGE.parent)?.valueReference?.reference)],
    ["Order", "extension: page-order", show(ext(EXT_PAGE.order)?.valueDecimal)],
    ["From template", "extension: from-template", show(ext(EXT_PAGE.fromTemplate)?.valueUri)],
  ];
  return rows.map(([field, element, value]) => ({ field, element, value }));
}

function pageDiff(a: Page, b: Page): Change[] {
  const out: Change[] = [];
  if (a.title !== b.title) out.push({ field: "Title", from: a.title, to: b.title });
  if (a.parent !== b.parent) out.push({ field: "Parent page", from: a.parent ?? "None", to: b.parent ?? "None" });
  const ma = sectionsToMarkdown(a.sections), mb = sectionsToMarkdown(b.sections);
  if (ma !== mb) out.push({ field: "Content", text: [ma, mb] });
  return out;
}

export const PAGE_KIND: Kind<Page> = {
  id: "page", name: "Page", plural: "Pages", resourceType: "Composition",
  matches: (r) => isPageResource(r) && !isDraft(r),
  parse: compositionToPage,
  key: (p) => p.title,
  title: (p) => p.title,
  href: pageHref,
  space: spaceKeyOf,
  icon: () => <Icon name="list" />,
  status: { name: (p) => (p.type === "wiki-template" ? "Template" : "Published"), badge: () => null, done: () => false },
  people: [{ label: "Published by", element: "Composition.attester.party", of: (p) => p.publishedBy }],
  dates: [{ label: "Published", element: "Composition.date", of: (p) => p.date }],
  fhir: {
    rows: pageRows,
    queries: (p) => [
      { label: "Draft", query: `Composition?_id=${p.id}-draft` },
      ...(p.space ? [{ label: "Pages in this space", query: `Composition?subject=Group/${p.space}&status=final,amended&_elements=title,extension` }] : []),
    ],
  },
  // The publisher of each version (the first version's creator).
  activity: { comments: true, who: (p) => p.publishedBy, created: (p) => p.raw?.meta?.versionId === "1" ? p.date : undefined, diff: pageDiff },
  views: ["list"],
};
registerKind(PAGE_KIND);
