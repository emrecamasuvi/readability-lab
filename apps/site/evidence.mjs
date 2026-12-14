// Static, addressable records for readers without a workbench checkout.
const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const reviewLabels = {
  "verified-abstract": "Abstract checked",
  "verified-full-text": "Full text checked",
  "verified-normative": "Standards text checked",
  "unverified-secondary": "Secondary summary only",
};

export function evidencePage(registry, csp, style) {
  const sources = new Map(registry.sources.map((s) => [s.id, s]));
  const claims = new Map(registry.claims.map((c) => [c.id, c]));
  // Same rule as `conflictResolvers` in core (a unit test keeps them aligned): the active
  // non-empirical claims that cite both sides of a conflict.
  const resolvers = (a, b) => registry.claims.filter((c) => c.kind !== "empirical" && c.status !== "withdrawn" && c.status !== "superseded" && c.relatedClaims.includes(a) && c.relatedClaims.includes(b));
  function connections(label, ids, from = null) {
    if (!ids.length) return "";
    const items = ids.map((id) => {
      const weighed = from ? resolvers(from, id) : [];
      const note = weighed.length ? ` <span class="dim">· weighed in ${weighed.map((r) => `<a href="#${escape(r.id)}">${escape(r.title)}</a>`).join(", ")}</span>` : "";
      return `<li><a href="#${escape(id)}">${escape(claims.get(id).title)}</a>${note}</li>`;
    });
    return `<div class="crosslinks"><h3>${label}</h3><ul>${items.join("")}</ul></div>`;
  }
  function citation({ sourceId, locator }) {
    const source = sources.get(sourceId);
    const title = escape(source.title);
    const link = source.review.status.startsWith("verified-") && /^https?:/.test(source.url)
      ? `<a href="${escape(source.url)}">${title}</a>` : title;
    return `<li>${link} · ${escape(reviewLabels[source.review.status] ?? source.review.status)}${locator ? " · " + escape(locator) : ""}</li>`;
  }
  // Keep stable claim anchors while making the index navigable without a client bundle.
  const groups = [
    ["Starting points", ["BASE", "ADAPT"]],
    ["Line length", ["CPL"]],
    ["Spacing and alignment", ["LH", "SPACE", "PARA", "ALIGN"]],
    ["Type and size", ["FONT", "SIZE", "WEIGHT", "DYS"]],
    ["Contrast and colour", ["CONTRAST", "THEME", "APCA"]],
    ["Accessibility", ["WCAG"]],
    ["Reading on screens", ["NAV", "OUT"]],
    ["Methods and limits", ["METH", "UNKNOWN"]],
  ];
  const topics = groups.map(([title, codes]) => ({
    title, anchor: "topic-" + codes[0],
    claims: registry.claims.filter((c) => codes.includes(c.id.split("-")[1])),
  }));
  const uncategorised = registry.claims.filter((c) => !topics.some((topic) => topic.claims.includes(c)));
  if (uncategorised.length) topics.push({ title: "Other research", anchor: "other", claims: uncategorised });
  const topicByClaim = new Map(topics.flatMap((t) => t.claims.map((c) => [c.id, t])));
  const articles = registry.claims.map((c) => {
    const topic = topicByClaim.get(c.id);
    return `<article class="panel" id="${escape(c.id)}" tabindex="-1">
    <p class="label"><a href="#${escape(c.id)}">${escape(c.id)}</a> · Revision ${c.revision} · ${escape(c.kind)} · ${c.status === "reviewed" ? "Reviewed" : "Awaiting review"}</p>
    <h2>${escape(c.title)}</h2>
    ${c.basis ? "<p><strong>Project judgment based on a secondary summary.</strong></p>" : ""}
    <p>${escape(c.plain)}</p>
    <p class="dim">Scope · ${[...c.scope.scripts, ...c.scope.contexts].map(escape).join(" · ")}</p>
    ${c.limitations.length ? `<ul>${c.limitations.map((l) => `<li>${escape(l)}</li>`).join("")}</ul>` : ""}
    <details><summary>Study details and sources</summary>
      <p>${escape(c.statement)}</p>
      ${c.study ? `<p>${[c.study.population,c.study.sampleSize,c.study.device,c.study.comparator].filter(Boolean).map(escape).join(" · ")}</p>` : ""}
      <ul>${c.sources.map(citation).join("")}</ul>
    </details>
    ${connections("Conflicting results", c.conflictsWith, c.id)}
    ${connections("Related findings", c.relatedClaims)}
    <div class="record-nav">
      <a href="#${topic.anchor}">↑ ${topic.title}</a>
      <a href="#index">All topics</a>
      <a href="../#evidence">Readability Lab</a>
    </div>
  </article>`;
  }).join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="${csp}"><title>Evidence registry · Readability Lab</title>
    <meta name="color-scheme" content="light dark">
    ${style}</head><body><main class="registry" id="index">
    <header class="panel research">
      <a href="../#evidence">← Readability Lab</a>
      <h1>Evidence <span>index.</span></h1>
      <p>${registry.claims.length} claims from ${registry.sources.length} sources. Choose a topic to find a claim, its scope and the studies behind it.</p>
      <p><a href="https://github.com/emrecamasuvi/readability-lab/blob/main/evidence/VERIFICATION.md">How we checked the sources</a> · <a href="#gaps">Open questions</a></p>
      <ul class="topics">${topics.map((t) => `<li><a class="pill" href="#${t.anchor}">${t.title}</a></li>`).join("")}</ul>
    </header>
    ${topics.map((t) => `<section class="panel research" id="${t.anchor}">
      <div class="index"><span>${t.claims.length} claims</span></div>
      <h2>${t.title}</h2>
      <ol class="contents">${t.claims.map((c) => `<li><a href="#${escape(c.id)}">${escape(c.title)}</a></li>`).join("")}</ol>
      <a href="#index">All topics ↑</a>
    </section>`).join("")}
    ${articles}
    <section class="panel review" id="gaps">
      <div class="index"><span>Version ${escape(registry.registryVersion)} · ${escape(registry.checkedOn)}</span></div>
      <h2>Open questions</h2>
      <p>${escape(registry.synthesis.note)}</p>
      <ul>${registry.gaps.map((g) => `<li>${escape(g.id)} · ${escape(g.description)}</li>`).join("")}</ul>
      <a href="#index">All topics ↑</a>
    </section>
    </main></body></html>`;
}
