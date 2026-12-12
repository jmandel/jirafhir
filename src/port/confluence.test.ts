import { describe, expect, test } from "bun:test";
import { convertStorage, labelsToProperties, pageGrade, cleanKey, votesFromView, type ConvertContext } from "./confluence";
import { markdownToSections } from "../wiki/model";
import { propLines } from "../blocks/properties";
import { embedsOf, transclusionsOf, pageLinksOf, mentionsOf } from "../blocks/model";
import { actionItems } from "../blocks/checklist";

const imported = new Map([["Antitrust statement", "Antitrust statement"], ["FHIR-I Minutes 2026-12-01", "FHIR-I Minutes 2026-12-01"], ["Track A", "Track A"]]);
const ctx: ConvertContext = {
  pageId: "1", spaceKey: "FHIRI", title: "This page",
  page: (r) => imported.get(r.title),
  pageById: (id) => (id === "510233884" ? "FHIR-I Minutes 2026-12-01" : undefined),
  user: (u) => (u.userKey === "k-josh" ? { handle: "jmandel", name: "Josh Mandel" } : u.userKey === "k-anne" ? { name: "Anne Example" } : undefined),
  attachment: (a) => (a.filename === "pic.png" ? { url: "/fhir/Binary/cf-att-9", image: true } : a.filename === "deck.pdf" ? { url: "https://confluence.hl7.org/download/attachments/1/deck.pdf" } : a.filename === "PSS.png" ? { url: "/fhir/Binary/cf-att-10", image: true } : undefined),
  attachments: () => [{ filename: "deck.pdf", url: "https://confluence.hl7.org/download/attachments/1/deck.pdf", size: 3_600_000 }],
  space: (k) => (k === "FHIRI" || k === "FMG" ? k : undefined),
  jira: (k) => (k === "FHIR-1" ? { summary: "Fix it", status: "Applied" } : undefined),
};
const md = (x: string, c: ConvertContext = ctx) => convertStorage(x, c).markdown.trim();
const notes = (x: string, c: ConvertContext = ctx) => convertStorage(x, c).notes;
const macro = (name: string, params: Record<string, string> = {}, body = "", kind: "rich" | "plain" = "rich") =>
  `<ac:structured-macro ac:name="${name}" ac:schema-version="1">${Object.entries(params).map(([k, v]) => `<ac:parameter ac:name="${k}">${v}</ac:parameter>`).join("")}${body ? (kind === "rich" ? `<ac:rich-text-body>${body}</ac:rich-text-body>` : `<ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body>`) : ""}</ac:structured-macro>`;

describe("text and structure", () => {
  test("headings: the shallowest level becomes ## (Stoke sections)", () => {
    const out = md("<h1>Agenda</h1><p>a</p><h2>Item</h2><p>b</p><h1>Notes</h1>");
    expect(out).toBe("## Agenda\n\na\n\n### Item\n\nb\n\n## Notes");
    expect(markdownToSections(out).map((s) => s.title)).toEqual(["Agenda", "Notes"]);
  });
  test("a rare top level (one h1 after many h2) is a peer of the next; headings keep link labels only", () => {
    expect(md("<h2>A</h2><h2>B</h2><h2>C</h2><h1>Action Items</h1>")).toBe("## A\n\n## B\n\n## C\n\n## Action Items");
    expect(md(`<h2>${macro("jira", { key: "FHIR-9" })} <strong>x</strong></h2>`)).toBe("## FHIR-9 **x**");
    expect(md('<h2><ac:image><ri:attachment ri:filename="pic.png" /></ac:image> Logo</h2>')).toBe("## ![pic](/fhir/Binary/cf-att-9) Logo");
  });
  test("HTML entities, nbsp and inline formatting", () => {
    expect(md("<p>It&rsquo;s&nbsp;<strong>bold </strong>and <em>it</em> <s>gone</s> <code>a|b</code> x<sup>2</sup></p>"))
      .toBe("It’s **bold** and *it* ~~gone~~ `a|b` x<sup>2</sup>");
  });
  test("Markdown characters in text are escaped, line starts too", () => {
    expect(md("<p>a*b* [x] snake_case _y_ &lt;div&gt;</p><p># not a heading</p><p>1. not a list</p>"))
      .toBe("a\\*b\\* \\[x\\] snake_case \\_y\\_ &lt;div>\n\n\\# not a heading\n\n1\\. not a list");
  });
  test("line breaks stay line breaks; hr; blockquote", () => {
    expect(md("<p>one<br />two</p><hr /><blockquote><p>q</p></blockquote>")).toBe("one\ntwo\n\n---\n\n> q");
  });
  test("nested lists, ordered lists, paragraphs in items", () => {
    expect(md("<ul><li>a<ul><li>b</li></ul></li><li><p>c</p><p>d</p></li></ul><ol><li>x</li><li>y</li></ol>"))
      .toBe("- a\n  - b\n- c\n\n  d\n\n1. x\n2. y");
  });
  test("code: macro with language, pre, noformat", () => {
    expect(md(macro("code", { language: "json" }, '{"a": "```"}', "plain"))).toBe('````json\n{"a": "```"}\n````');
    expect(md("<pre>x &lt; y</pre>")).toBe("```\nx < y\n```");
    expect(md(macro("noformat", {}, "plain text", "plain"))).toBe("```\nplain text\n```");
  });
  test("emoticons and dates", () => {
    expect(md('<p><ac:emoticon ac:name="tick" /> done <time datetime="2026-12-12" /></p>')).toBe("✅ done 2026-12-12");
  });
});

describe("links", () => {
  test("a link to an imported page becomes [[Title]]; to a page not imported, a Confluence link", () => {
    expect(md('<p><ac:link><ri:page ri:content-title="Antitrust statement" /></ac:link></p>')).toBe("[[Antitrust statement]]");
    const out = convertStorage('<p><ac:link><ri:page ri:content-title="Elsewhere" ri:space-key="TSC" /><ac:plain-text-link-body><![CDATA[see this]]></ac:plain-text-link-body></ac:link></p>', ctx);
    expect(out.markdown.trim()).toBe("[see this](https://confluence.hl7.org/display/TSC/Elsewhere)");
    expect(out.notes).toContainEqual({ what: "link:page-not-imported", grade: "approximate", detail: "Elsewhere" });
  });
  test("a different link label is noted (Stoke links show the title)", () => {
    const out = convertStorage('<p><ac:link><ri:page ri:content-title="Track A" /><ac:link-body>the <b>track</b></ac:link-body></ac:link></p>', ctx);
    expect(out.markdown.trim()).toBe("[[Track A]]");
    expect(out.notes.map((n) => n.what)).toContain("link:label");
  });
  test("Confluence URLs to imported pages are rewritten; other URLs stay", () => {
    expect(md('<p><a href="https://confluence.hl7.org/spaces/FHIRI/pages/510233884/FHIR+Infrastructure+Minutes">x</a> <a href="https://example.org/a b">ex</a> <a href="https://hl7.org">https://hl7.org</a></p>'))
      .toBe("[[FHIR-I Minutes 2026-12-01]] [ex](https://example.org/a%20b) https://hl7.org");
  });
  test("mentions: a resolvable user is @handle, others their name", () => {
    const out = convertStorage('<p><ac:link><ri:user ri:userkey="k-josh" /></ac:link> and <ac:link><ri:user ri:userkey="k-anne" /></ac:link></p>', ctx);
    expect(out.markdown.trim()).toBe("@jmandel and Anne Example");
    expect(mentionsOf(out.markdown)).toEqual(["jmandel"]);
    expect(out.notes.map((n) => n.what)).toEqual(["mention", "mention:unresolved"]);
  });
  test("attachments: images become Binary images, files links", () => {
    expect(md('<p><ac:image ac:width="300"><ri:attachment ri:filename="pic.png" /></ac:image></p>')).toBe("![pic](/fhir/Binary/cf-att-9)");
    expect(md('<p><ac:link><ri:attachment ri:filename="deck.pdf" /></ac:link></p>')).toBe("[deck.pdf](https://confluence.hl7.org/download/attachments/1/deck.pdf)");
    expect(notes('<p><ac:image><ri:attachment ri:filename="gone.png" /></ac:image></p>')).toContainEqual({ what: "image:missing", grade: "lossy", detail: "gone.png" });
  });
});

describe("tables", () => {
  test("a table with a header row is a pipe table", () => {
    expect(md("<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></tbody></table>"))
      .toBe("| A | B |\n| --- | --- |\n| 1 | x\\|y |");
  });
  test("merged cells are expanded (content in the first cell) and noted", () => {
    const out = convertStorage('<table><tr><th colspan="2">Wide</th></tr><tr><td rowspan="2">tall</td><td>1</td></tr><tr><td>2</td></tr></table>', ctx);
    expect(out.markdown.trim()).toBe("| Wide |   |\n| --- | --- |\n| tall | 1 |\n|   | 2 |");
    expect(out.notes.map((n) => n.what)).toContain("table:merged-cells");
  });
  test("block content in a cell is flattened onto one line", () => {
    expect(md("<table><tr><th>H</th></tr><tr><td><p>a</p><ul><li>b</li><li>c</li></ul></td></tr></table>"))
      .toBe("| H |\n| --- |\n| a<br>• b<br>• c |");
  });
  test("no header row: the first row is shown as the header (noted)", () => {
    expect(notes("<table><tr><td>a</td></tr><tr><td>b</td></tr></table>").map((n) => n.what)).toContain("table:no-header-row");
  });
});

describe("macros", () => {
  test("details -> ## Properties lines (keys cleaned); complex rows stay in the page", () => {
    const x = macro("details", {}, "<table><tbody><tr><th>Track Lead Email(s) </th><td><p>a@b.org</p></td></tr><tr><th>Status</th><td>" + macro("status-handy", { Status: "Approved" }) + "</td></tr><tr><th>Lead</th><td><ac:link><ri:user ri:userkey=\"k-josh\" /></ac:link></td></tr><tr><th>Scenarios</th><td><table><tr><td>x</td></tr></table></td></tr></tbody></table>");
    const out = convertStorage(x, ctx);
    expect(out.properties).toEqual([{ key: "Track Lead Email(s)", value: "a@b.org" }, { key: "Status", value: "**Approved**" }, { key: "Lead", value: "@jmandel" }]);
    expect(out.markdown).toContain("Scenarios");
    expect(out.notes.find((n) => n.what === "macro:details")?.grade).toBe("approximate");
  });
  test("details in a template: empty values become hinted keys", () => {
    const out = convertStorage(macro("details", {}, "<table><tr><th>Owner</th><td><ac:placeholder>Who owns it</ac:placeholder></td></tr></table>"), { ...ctx, template: true });
    expect(out.properties).toEqual([{ key: "Owner", value: "<!-- Who owns it -->" }]);
  });
  test("detailssummary -> a pages list with the headings as columns", () => {
    const out = md(macro("detailssummary", { headings: "Short Description, Type, Track Lead(s)", cql: 'label = &quot;connectathon&quot; and space = currentSpace() and parent = currentContent()' }));
    expect(out).toBe('```pages\nLabels ~ "connectathon"\nin this space\nunder this page\nshow title, Short Description, Type, Track Lead(s)\n```');
    const e = embedsOf(out)[0];
    expect(e.kind).toBe("pages");
  });
  test("jira: one key is a link with the snapshot; a JQL table is a link to the search", () => {
    expect(md(`<p>${macro("jira", { server: "Jira", key: "FHIR-1" })} and ${macro("jira", { key: "FHIR-2" })}</p>`))
      .toBe("[FHIR-1](https://jira.hl7.org/browse/FHIR-1) Fix it (Applied) and [FHIR-2](https://jira.hl7.org/browse/FHIR-2)");
    const q = convertStorage(macro("jira", { jqlQuery: "issuetype = PSS", maximumIssues: "1000" }), ctx);
    expect(q.markdown).toContain("https://jira.hl7.org/issues/?jql=issuetype%20%3D%20PSS");
    expect(q.notes[0]).toMatchObject({ what: "macro:jira-query", grade: "lossy" });
  });
  test("jira, mirrored: a key is a bare live reference; JQL becomes an issues list, or a link with the reason", () => {
    const mirrored: ConvertContext = {
      ...ctx, issueKey: (k) => k.startsWith("FHIR-"),
      jql: (q, cols) => (q.startsWith("project = FHIR") ? { query: "tracker = FHIR AND status = Triaged", order: "ORDER BY key", show: cols ? cols.split(",") : ["key", "summary", "status"], dropped: q.includes("cf[") ? ["ORDER BY cf[11402]"] : [] } : { error: "filter 23033: a saved Jira filter" }),
    };
    expect(md(`<p>${macro("jira", { key: "FHIR-9" })} - done</p>`, mirrored)).toBe("FHIR-9 - done");
    expect(notes(`<p>${macro("jira", { key: "FHIR-9" })}</p>`, mirrored)[0]).toMatchObject({ what: "macro:jira", grade: "exact" });
    expect(md(macro("jira", { jqlQuery: "project = FHIR AND status = Triaged", columns: "key,summary" }), mirrored)).toBe("```issues\ntracker = FHIR AND status = Triaged\nORDER BY key\nshow key, summary\n```");
    expect(notes(macro("jira", { jqlQuery: "project = FHIR ORDER BY cf[11402]" }), mirrored)[0]).toMatchObject({ what: "macro:jira-query", grade: "approximate" });
    // A list inside a list item goes right after the list (live lists are top-level blocks).
    expect(md(`<ul><li>Block vote ${macro("jira", { jqlQuery: "project = FHIR AND status = Triaged" })}</li><li>next</li></ul>`, mirrored))
      .toBe("- Block vote\n- next\n\n```issues\ntracker = FHIR AND status = Triaged\nORDER BY key\nshow key, summary, status\n```");
    const f = convertStorage(macro("jira", { jqlQuery: "filter=23033" }), mirrored);
    expect(f.markdown).toContain("*(not translated: filter 23033: a saved Jira filter)*");
    expect(f.notes[0]).toMatchObject({ what: "macro:jira-query", grade: "lossy" });
  });
  test("children, pagetree, contentbylabel -> pages lists", () => {
    expect(md(macro("children", { sort: "title" }))).toBe("```pages\nunder this page\nORDER BY title\nshow title\n```");
    expect(md(macro("contentbylabel", { labels: "meeting-notes", spaces: "@self" }))).toBe('```pages\nin this space\nLabels ~ "meeting-notes"\nORDER BY updated DESC\nshow title, updated\n```');
    expect(md(macro("pagetree", { root: "@self" }))).toBe("```pages\nunder this page\nshow title\n```");
  });
  test("include / excerpt-include -> ![[…]]", () => {
    const inc = (n: string, t: string) => `<ac:structured-macro ac:name="${n}"><ac:parameter ac:name=""><ac:link><ri:page ri:content-title="${t}" /></ac:link></ac:parameter></ac:structured-macro>`;
    const out = md(inc("include", "Antitrust statement") + inc("excerpt-include", "Track A"));
    expect(out).toBe("![[Antitrust statement]]\n\n![[Track A]]");
    expect(transclusionsOf(out).map((t) => t.ref)).toEqual(["Antitrust statement", "Track A"]);
    expect(notes(inc("include", "Nowhere")).find((n) => n.what === "macro:include")).toMatchObject({ what: "macro:include", grade: "lossy" });
  });
  test("info / tip / note / warning / panel -> callouts", () => {
    expect(md(macro("info", { title: "Heads up" }, "<p>Read this</p>"))).toBe("> [!NOTE]\n> **Heads up**\n>\n> Read this");
    expect(md(macro("note", {}, "<p>careful</p>"))).toBe("> [!WARNING]\n>\n> careful");
    expect(md(macro("warning", {}, "<p>danger</p>"))).toBe("> [!CAUTION]\n>\n> danger");
    expect(md(macro("panel", { title: "Box" }, "<p>in a box</p>"))).toBe("> **Box**\n>\n> in a box");
  });
  test("toc dropped (automatic outline); expand shown open; layouts linear", () => {
    expect(md(macro("toc") + "<p>x</p>")).toBe("x");
    expect(md(macro("expand", { title: "More" }, "<p>hidden</p>"))).toBe("**More**\n\nhidden");
    const lay = "<ac:layout><ac:layout-section ac:type=\"two_equal\"><ac:layout-cell><p>left</p></ac:layout-cell><ac:layout-cell><p>right</p></ac:layout-cell></ac:layout-section></ac:layout>";
    expect(md(lay)).toBe("left\n\nright");
    expect(notes(lay)[0]).toMatchObject({ what: "layout:columns", grade: "approximate" });
  });
  test("task lists -> action items when they name a person", () => {
    const x = '<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body><ac:link><ri:user ri:userkey="k-josh" /></ac:link> send the notes <time datetime="2027-01-07" /></ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>book room</ac:task-body></ac:task></ac:task-list>';
    const out = md(x);
    expect(out).toBe("- [ ] @jmandel send the notes by 2027-01-07\n- [x] book room");
    const items = actionItems(out, (h) => (h === "jmandel" ? "gh-jmandel" : undefined));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ owner: "gh-jmandel", due: "2027-01-07", done: false });
  });
  test("status lozenges -> bold text; html / iframe dropped; view-file -> link", () => {
    expect(md(`<p>${macro("status", { colour: "Green", title: "DONE" })}</p>`)).toBe("**DONE**");
    expect(notes(macro("html", {}, "<b>x</b>", "plain"))[0]).toMatchObject({ what: "macro:html", grade: "dropped" });
    expect(notes(macro("html-bobswift", {}, "<style>td{}</style>", "plain"))[0]).toMatchObject({ grade: "approximate" });
    expect(md(`<p><ac:structured-macro ac:name="view-file"><ac:parameter ac:name="name"><ri:attachment ri:filename="deck.pdf" /></ac:parameter></ac:structured-macro></p>`))
      .toBe("Attachment: [deck.pdf](https://confluence.hl7.org/download/attachments/1/deck.pdf)");
  });
  test("vote keeps its title and options (results live in the plugin)", () => {
    const out = convertStorage(macro("vote", { title: "FMG Reappointments" }, "abstain \naffirmative \nnegative", "plain"), ctx);
    expect(out.markdown.trim()).toBe("**Vote: FMG Reappointments** (options: abstain · affirmative · negative)");
    expect(out.notes[0].grade).toBe("lossy");
  });
  test("draw.io -> its preview image when there is one", () => {
    expect(md(macro("drawio", { diagramName: "PSS" }))).toBe("![PSS](/fhir/Binary/cf-att-10)");
    expect(notes(macro("drawio", { diagramName: "Nope" }))[0]).toMatchObject({ grade: "lossy" });
  });
  test("attachments macro lists the page's files", () => {
    expect(md(macro("attachments"))).toBe("- [deck.pdf](https://confluence.hl7.org/download/attachments/1/deck.pdf) (3.6 MB)");
  });
  test("form plugins are dropped with a note, not shown as their field definitions", () => {
    const out = convertStorage(macro("confiform", { formName: "intake" }, macro("confiform-field-definition", { fieldName: "summary" }) + "<p>staff fields</p>"), ctx);
    expect(out.markdown.trim()).toBe('*(Form "intake" was not ported: it needs a Stoke form.)*');
    expect(out.notes[0]).toMatchObject({ what: "macro:confiform", grade: "dropped" });
  });
  test("buttons next to each other stay apart", () => {
    expect(md(`<p>${macro("auibutton", { title: "A", url: "https://a.org" })}${macro("auibutton", { title: "B", url: "https://b.org" })}</p>`)).toBe("[A](https://a.org) [B](https://b.org)");
  });
  test("unknown macro: contents kept and graded lossy", () => {
    const out = convertStorage(macro("mystery", {}, "<p>inside</p>"), ctx);
    expect(out.markdown.trim()).toBe("inside");
    expect(out.notes[0]).toMatchObject({ what: "macro:mystery", grade: "lossy" });
  });
  test("templates: placeholders become hints", () => {
    expect(md("<p><ac:placeholder>Describe the track</ac:placeholder></p>", { ...ctx, template: true })).toBe("<!-- Describe the track -->");
    expect(md("<p><ac:placeholder>Describe the track</ac:placeholder></p>")).toBe("");
  });
  test("ADF panels and decisions", () => {
    expect(md('<ac:adf-extension><ac:adf-node type="panel"><ac:adf-attribute key="panel-type">note</ac:adf-attribute><ac:adf-content><p>x</p></ac:adf-content></ac:adf-node><ac:adf-fallback><p>x</p></ac:adf-fallback></ac:adf-extension>'))
      .toBe("> [!IMPORTANT]\n>\n> x");
  });
});

describe("votes", () => {
  const view = `<h2><span class="survey-vote-title-anchor">FMG Reappointments</span></h2><table class="voteTable"><thead><tr><th>Choices</th></tr></thead><tbody>
    <tr><td>abstain</td><td class="voteColumn"><span class="survey-vote-choice castvote" alt="FMG Reappointments" title="abstain"></span></td><td class="resultColumn"><div class="resultsbar-text"> 1 Vote , 9% </div></td><td><i> lloyd </i></td><td></td></tr>
    <tr><td>affirmative</td><td class="voteColumn"><span class="castvote" alt="FMG Reappointments"></span></td><td><div class="resultsbar-text"> 10 Votes , 90% </div></td><td><i> david.pyke , chris </i><a href="mailto:x@y.org">mail</a></td><td>ok by me</td></tr>
    </tbody></table>`;
  test("results are read from the rendered vote table (no emails)", () => {
    const r = votesFromView(view).get("FMG Reappointments")!;
    expect(r).toEqual({ total: 11, choices: [{ choice: "abstain", votes: 1, voters: ["lloyd"] }, { choice: "affirmative", votes: 10, voters: ["david.pyke", "chris"] }], comments: ["ok by me"] });
  });
  test("a vote in a table cell (e-vote pages) is one line per choice", () => {
    const res = votesFromView(view);
    const out = md(`<table><tr><th>Item</th><th>Vote</th></tr><tr><td>x</td><td>${macro("vote", { title: "FMG Reappointments" }, "abstain", "plain")}</td></tr></table>`, { ...ctx, vote: (t) => res.get(t) });
    expect(out.split("\n")[2]).toBe("| x | **Vote: FMG Reappointments** (11 votes when ported)<br>abstain: 1 (lloyd)<br>affirmative: 10 (david.pyke, chris)<br>Comment: ok by me |");
  });
  test("code in a cell is inline code", () => {
    expect(md("<table><tr><th>K</th></tr><tr><td><pre>TBD</pre></td></tr></table>")).toBe("| K |\n| --- |\n| `TBD` |");
  });
  test("a vote with results becomes a results table", () => {
    const res = votesFromView(view);
    const out = convertStorage(macro("vote", { title: "FMG Reappointments" }, "abstain\naffirmative", "plain"), { ...ctx, vote: (t) => res.get(t) });
    expect(out.markdown.trim()).toBe("**Vote: FMG Reappointments** (11 votes, results when ported)\n\n| Choice | Votes | Voters |\n| --- | --- | --- |\n| abstain | 1 | lloyd |\n| affirmative | 10 | david.pyke, chris |\n\n- ok by me");
    expect(out.notes[0]).toMatchObject({ what: "macro:vote", grade: "approximate" });
  });
});

describe("page level", () => {
  test("properties from details are valid Stoke property lines", () => {
    const out = convertStorage(macro("details", {}, "<table><tr><th>Key: with colon &lt;and lt</th><td>v</td></tr><tr><th>key</th><td>dup</td></tr><tr><th>Key</th><td>dup2</td></tr></table>"), ctx);
    const lines = out.properties.map((p) => `- ${p.key}: ${p.value}`).join("\n");
    expect(propLines(lines).map((l) => l.label)).toEqual(["Key with colon and lt", "key", "Key (2)"]);
  });
  test("cleanKey", () => { expect(cleanKey(" Track Kick off Call: ")).toBe("Track Kick off Call"); });
  test("state labels become a Status property; two states are flagged", () => {
    expect(labelsToProperties(["fhir-ig-proposal-approved", "fhir"])).toEqual({ properties: [{ key: "Status", value: "Approved" }], rest: ["fhir"], conflicts: [] });
    expect(labelsToProperties(["fhir-ig-proposal-approved", "fhir-ig-proposal-pending"]).conflicts).toEqual(["Status: Approved + Pending"]);
  });
  test("page grade is the worst note", () => {
    expect(pageGrade([])).toBe("exact");
    expect(pageGrade([{ what: "a", grade: "approximate" }, { what: "b", grade: "lossy" }])).toBe("lossy");
  });
  test("pageLinksOf finds the converted links", () => {
    expect(pageLinksOf(md('<p><ac:link><ri:page ri:content-title="Track A" /></ac:link></p>')).map((l) => l.page)).toEqual(["Track A"]);
  });
});
