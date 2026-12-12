// The Inbox's "Action items": open checklist lines that name you, on any published page, grouped by
// page, oldest due first (docs/page-blocks.md, "Action items"). One search: pages whose derived
// action-item extensions have an open item for you (action-owner-done=<NS>/Practitioner/<you>|false);
// the items are then picked out of each page. Ticking one edits that line of the page ($tick).
import React, { useEffect, useState } from "react";
import { fhir, searchAll } from "../fhir";
import { Link } from "../router";
import { attempt, localDay, useStore } from "../store";
import { Spinner, fmtDate } from "../ui";
import { CS_WIKI } from "../wiki/model";
import { actionsOf, ownerSystem, type StoredItem } from "./checklist";
import { itemWords } from "./resolve";

export interface PageItems { page: any; href: string; title: string; items: StoredItem[] }

export function useMyActionItems(me: string) {
  const spaces = useStore((s) => s.spaces);
  const [groups, setGroups] = useState<PageItems[] | null>(null);
  const load = () => {
    if (!me) { setGroups([]); return; }
    searchAll(`Composition?action-owner-done=${encodeURIComponent(`${ownerSystem(me)}|false`)}&type=${encodeURIComponent(`${CS_WIKI}|wiki-page`)}&status=final,amended&_elements=id,title,subject,category,extension&_count=200`, true).then((cs) => {
      const out = cs.filter((c) => !(c.extension || []).some((e: any) => e.url?.endsWith("/draft-of"))).map((c) => {
        const space = spaces.find((s) => `Group/${s.id}` === c.subject?.reference);
        const home = (c.category || []).some((cc: any) => cc.coding?.some((x: any) => x.code === "home"));
        const items = actionsOf(c).filter((a) => a.owner === me && !a.done).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
        return { page: c, href: home && space ? `/s/${space.key}` : `/pages/${c.id}`, title: home && space ? space.name : c.title, items };
      }).filter((g) => g.items.length);
      // Pages with the earliest due item first.
      out.sort((a, b) => (a.items[0].due ?? "9999").localeCompare(b.items[0].due ?? "9999") || a.title.localeCompare(b.title));
      setGroups(out);
    }, () => setGroups([]));
  };
  useEffect(load, [me, spaces.length]);
  return { groups, reload: load };
}

export function InboxActions({ me, groups, reload }: { me: string; groups: PageItems[] | null; reload: () => void }) {
  if (!groups) return <Spinner />;
  if (!groups.length) return <div className="empty-state small"><p className="muted">No open action items. A checklist line on a page that names you (<code>- [ ] @you Do it by 2027-01-07</code>) shows here.</p></div>;
  const today = localDay();
  const tick = async (g: PageItems, it: StoredItem) => {
    const ok = await attempt("Could not tick the item", () => fhir("POST", `Composition/${g.page.id}/$tick`, { resourceType: "Parameters", parameter: [{ name: "item", valueString: it.id }, { name: "done", valueBoolean: true }] }));
    if (ok) reload();
  };
  return (
    <div className="inbox-actions">
      {groups.map((g) => (
        <section key={g.page.id} className="inbox-action-group">
          <h3 className="inbox-action-page"><Link to={g.href}>{g.title}</Link></h3>
          <ul className="inbox-action-items">
            {g.items.map((it) => (
              <li key={it.id}>
                <input type="checkbox" aria-label={`Done: ${itemWords(it.text)}`} title="Tick when done (edits the page)" onChange={() => tick(g, it)} />
                <span className="grow">{itemWords(it.text)}</span>
                {it.due && <span className={`nowrap small ${it.due < today ? "inbox-overdue" : "muted"}`}>{it.due < today ? "Overdue · " : "Due "}{fmtDate(it.due)}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
