import React from "react";
import design from "../../docs/fhir-design.md" with { type: "text" };
import { Markdown } from "../markdown";
import { Icon } from "../ui";
import { aboutTarget } from "../agent/AgentMenu";
import { PageHeader } from "./kit/PageHeader";

/** The design write-up (docs/fhir-design.md), rendered in the app, with the way in for agents. */
export function About() {
  return (
    <div className="page w-list about-page">
      <PageHeader title={<h1>How it works</h1>} agent={aboutTarget()} />
      <p className="small about-agents">
        <b className="row-inline"><Icon name="agent" size={14} /> For LLM agents:</b> <a href="/llms.txt">/llms.txt</a> is the short guide and <a href="/llms-full.txt">/llms-full.txt</a> the full one, generated from this server's code and data.
        Every page's <b>Agent</b> menu copies an onboarding prompt with that page's requests and a scoped token; tokens are listed under <a href="/settings/agent-tokens">Agent tokens</a>.
      </p>
      <Markdown text={design} className="about-doc" />
    </div>
  );
}
