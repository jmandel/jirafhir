import React from "react";
import design from "../../docs/fhir-design.md" with { type: "text" };
import { Markdown } from "../markdown";

/** The design write-up (docs/fhir-design.md), rendered in the app. */
export function About() {
  return (
    <div className="page about-page">
      <Markdown text={design} className="about-doc" />
    </div>
  );
}
