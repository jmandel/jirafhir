// The vocabulary the page editor checks and completes against (src/blocks/editor.ts): spaces and
// people from the store, and two searches when the editor opens: published pages and templates
// (titles, section titles, templates' declarations) and forms (titles, question texts).
import { useEffect, useMemo, useState } from "react";
import { searchAll } from "../fhir";
import { useStore } from "../store";
import { CS_WIKI, compositionToPage } from "../wiki/model";
import { propSchema } from "./properties";
import type { EditorVocab } from "./editor";

export function useEditorVocab(fromTemplate?: string): EditorVocab | undefined {
  const spaces = useStore((s) => s.spaces);
  const trackers = useStore((s) => s.trackers);
  const users = useStore((s) => s.users);
  const [loaded, setLoaded] = useState<Pick<EditorVocab, "templates" | "forms" | "pages">>();
  useEffect(() => {
    let on = true;
    const t = encodeURIComponent(`${CS_WIKI}|`);
    Promise.all([
      searchAll(`Composition?type=${t}wiki-page,${t}wiki-template&status=final,amended&_elements=id,title,type,subject,section,extension&_count=500`, true),
      searchAll(`Questionnaire?_elements=id,url,title,version,item&_count=500`, true),
    ]).then(([cs, qs]) => {
      if (!on) return;
      const ps = cs.map(compositionToPage).filter((p) => !p.draftOf);
      const sectionTitles = (p: ReturnType<typeof compositionToPage>) => p.sections.flatMap((s) => [s.title ?? "", ...(s.sections || []).map((x) => x.title ?? "")]).filter(Boolean);
      const latest = new Map<string, any>();
      for (const q of qs) { const cur = latest.get(q.url ?? q.id); if (!cur || (parseInt(q.version ?? "1") || 1) > (parseInt(cur.version ?? "1") || 1)) latest.set(q.url ?? q.id, q); }
      const questions = (items: any[] = []): string[] => items.flatMap((i) => [...(i.type !== "group" && i.type !== "display" && i.text ? [i.text] : []), ...questions(i.item)]);
      setLoaded({
        pages: ps.map((p) => ({ id: p.id, title: p.title, sections: sectionTitles(p) })),
        templates: ps.filter((p) => p.type === "wiki-template").map((p) => ({ id: p.id, title: p.title, schema: propSchema(p.sections.find((s) => s.code === "properties")?.markdown) })),
        forms: [...latest.values()].filter((q) => q.title).map((q) => ({ title: q.title, questions: questions(q.item) })),
      });
    }, () => on && setLoaded({ pages: [], templates: [], forms: [] }));
    return () => { on = false; };
  }, []);
  return useMemo(() => loaded && {
    ...loaded,
    spaces: spaces.map((s) => ({ key: s.key, name: s.name })),
    trackers,
    users: [...users.values()].map((u) => ({ id: u.id, name: u.name, login: u.login })),
    ownTemplate: /^Composition\/([^/]+)\//.exec(fromTemplate ?? "")?.[1],
    helpHref: "/help/pages",
  }, [loaded, spaces, trackers, users, fromTemplate]);
}
