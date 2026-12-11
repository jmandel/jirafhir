import React from "react";
import design from "../../docs/fhir-design.md" with { type: "text" };
import { Markdown } from "../markdown";
import { AgentMenu, aboutTarget } from "../agent/AgentMenu";

/** The design write-up (docs/fhir-design.md), rendered in the app, with the way in for agents. */
export function About() {
  return (
    <div className="page about-page">
      <div className="about-agents row gap-sm">
        <p className="grow small">
          <b>For LLM agents:</b> <a href="/llms.txt">/llms.txt</a> is the short guide and <a href="/llms-full.txt">/llms-full.txt</a> the full one, generated from this server's code and data.
          Every object has an agent menu (top right) that copies a prompt with its exact requests and a scoped token; tokens are listed under <a href="/settings/agent-tokens">Agent tokens</a>.
        </p>
        <AgentMenu target={aboutTarget()} />
      </div>
      <Markdown text={design} className="about-doc" />
    </div>
  );
}
