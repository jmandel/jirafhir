import React from "react";
import type { Project } from "../model";
import { Link } from "../router";
import { useStore } from "../store";

export function useProjectData(key: string) {
  const project = useStore((s) => s.projects.find((p) => p.key === key));
  const data = useStore((s) => s.data[key]);
  return { project, data };
}

const VIEWS = [
  { id: "board", name: "Board" },
  { id: "backlog", name: "Backlog" },
  { id: "issues", name: "Issues" },
  { id: "reports", name: "Reports" },
];
/** Board / Backlog / Issues / Reports switcher, plus a jump to the same data as raw FHIR. */
export function ProjectTabs({ project, current }: { project: Project; current: string }) {
  return (
    <nav className="view-tabs" aria-label="Project views">
      {VIEWS.map((v) => (
        <Link key={v.id} to={`/p/${project.key}/${v.id}`} className={`view-tab ${current === v.id ? "on" : ""}`}>{v.name}</Link>
      ))}
      <Link to={`/fhir-console?q=${encodeURIComponent(`Task?group-identifier=${project.key}&_sort=-_lastUpdated`)}`} className="view-tab fhir-tab" title="See this project's issues as FHIR Tasks">FHIR</Link>
    </nav>
  );
}

export function ProjectHeader({ project, crumb, title, actions, children }: { project: Project; crumb: string; title: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div className="crumbs"><Link to="/">Projects</Link> / <Link to={`/p/${project.key}/board`}>{project.name}</Link> / <span>{crumb}</span></div>
      <div className="row">
        <h1>{title}</h1>
        <div className="grow" />
        {actions}
      </div>
      {children}
      <ProjectTabs project={project} current={crumb.toLowerCase()} />
    </div>
  );
}

// Epic chips: hue varies, but lightness/text carry the meaning, not colour alone.
const EPIC_COLORS = [
  { background: "#EAE6FF", color: "#403294" },
  { background: "#DFFCF0", color: "#216E4E" },
  { background: "#FFF7D6", color: "#7F5F01" },
  { background: "#E9F2FF", color: "#0055CC" },
  { background: "#FFECEB", color: "#AE2E24" },
  { background: "#F3F0FF", color: "#5E4DB2" },
];
export function epicColor(id: string) {
  return EPIC_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % EPIC_COLORS.length];
}
