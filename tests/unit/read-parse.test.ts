import { describe, expect, it } from "vitest";
import {
  detectFormat,
  InputTooLargeError,
  MAX_INPUT_BYTES,
  MAX_TREE_DEPTH,
  parseDocument,
  pickClipboardContent,
  type DocElement,
  type DocMediaPlaceholder,
  type DocNode,
} from "../../apps/site/read-parse.js";
import { SAMPLE_MARKDOWN } from "../../apps/site/read-sample.js";

function walk(nodes: DocNode[], fn: (n: DocNode, depth: number) => void, depth = 0): void {
  for (const n of nodes) {
    fn(n, depth);
    if (n.type === "element") walk(n.children, fn, depth + 1);
  }
}

function textOf(nodes: DocNode[]): string {
  let out = "";
  walk(nodes, (n) => {
    if (n.type === "text") out += n.value;
  });
  return out;
}

describe("read-parse: format detection & clipboard selection", () => {
  it("defaults README-style Markdown starting with <div align=center> to markdown", () => {
    const readme = '<div align="center">\n  <h1>My Lib</h1>\n</div>\n\n## Install\n\n```sh\npnpm i my-lib\n```';
    expect(detectFormat(readme)).toBe("markdown");
  });

  it("ignores HTML tags quoted in Markdown code when detecting the format", () => {
    for (const md of [
      "Put the script inside the `<head>` tag.",
      "Use ``<body class=`x`>`` here.",
      "Compare `<p>one</p>` with `<p>two</p>`.",
      "# Page\n\n```html\n<!doctype html>\n<html><head></head><body></body></html>\n```",
      "Intro\n\n~~~~html\n~~~\n<body>\n~~~~\n\nOutro",
      "1. Step\n\n   ```html\n   <head></head>\n   ```",
      "Unclosed fence\n\n```html\n<html>",
    ]) {
      expect(detectFormat(md), md).toBe("markdown");
    }
  });

  it("still detects HTML documents that contain backticks or fences", () => {
    for (const html of [
      "<html><body><p>Run `x`</p></body></html>",
      "<!-- a stray ` mark --><html><body><p>Hi</p></body></html>",
      "<!doctype html>\n<pre>\n```\n<body>\n```\n</pre>",
      "<p>one ` mark</p><p>two ` marks</p>",
      "Stray ` tick\n\n<body>text</body>\n\nother ` tick",
    ]) {
      expect(detectFormat(html), html).toBe("html");
    }
  });

  it("detects full HTML documents and pure HTML snippets", () => {
    expect(detectFormat("<!DOCTYPE html><html><body><p>Hello</p></body></html>")).toBe("html");
    expect(detectFormat("<html><body><h1>Hi</h1></body></html>")).toBe("html");
    expect(detectFormat("<article><h1>Title</h1><p>First paragraph.</p><p>Second paragraph.</p></article>")).toBe("html");
  });

  it("prefers plain text when clipboard plain text already looks like Markdown or HTML source", () => {
    const vsCodeHtml = '<meta charset="utf-8"><div style="font-family: monospace"><span># Heading</span></div>';
    expect(pickClipboardContent("# Heading\n\nBody text", vsCodeHtml)).toEqual({
      text: "# Heading\n\nBody text",
      format: "auto",
    });
    expect(pickClipboardContent("<p>Raw html</p>", "<div>&lt;p&gt;Raw html&lt;/p&gt;</div>")).toEqual({
      text: "<p>Raw html</p>",
      format: "auto",
    });
  });

  it("picks semantic rich HTML when plain text is unformatted prose", () => {
    const rich = "<article><h1>Essay</h1><p>Read <strong>carefully</strong>.</p></article>";
    expect(pickClipboardContent("Essay\nRead carefully.", rich)).toEqual({
      text: rich,
      format: "html",
    });
  });
});

describe("read-parse: Markdown parsing", () => {
  it("parses headings, lists, task items, blockquotes, tables, code blocks, and decodes entities outside code", () => {
    const md = [
      "# Hello &mdash; World",
      "",
      "A paragraph with **bold**, *italic*, ~~strike~~, `a < b & &mdash;` and &copy; 2026.",
      "",
      "> Quoted &ldquo;wisdom&rdquo;",
      "",
      "- [x] Done",
      "- [ ] Todo",
      "",
      "| Col A | Col B |",
      "| :--- | ---: |",
      "| one | 2 |",
      "",
      "```ts",
      "const x = 1 < 2 && &amp;;",
      "```",
    ].join("\n");

    const doc = parseDocument(md, "markdown");
    expect(doc.format).toBe("markdown");
    expect(doc.title).toBe("Hello — World");
    expect(doc.stats.fallbackPlainText).toBe(false);
    expect(doc.stats.words).toBeGreaterThan(15);

    const allText = textOf(doc.nodes);
    expect(allText).toContain("Hello — World");
    expect(allText).toContain("© 2026");
    expect(allText).toContain("“wisdom”");
    // Code tokens must NOT decode entities or alter `<`/`&`
    expect(allText).toContain("a < b & &mdash;");
    expect(allText).toContain("const x = 1 < 2 && &amp;;");
    expect(allText).toContain("[x] ");
    expect(allText).toContain("[ ] ");

    const tags: string[] = [];
    walk(doc.nodes, (n) => {
      if (n.type === "element") tags.push(n.tag);
    });
    expect(tags).toEqual(expect.arrayContaining(["h1", "p", "strong", "em", "del", "code", "blockquote", "ul", "li", "table", "thead", "tbody", "th", "td", "pre"]));
  });

  it("handles split inline HTML tags inside Markdown paragraphs", () => {
    const doc = parseDocument("Hello <b>bold <i>italic</i></b> world", "markdown");
    const strongish: DocElement[] = [];
    walk(doc.nodes, (n) => {
      if (n.type === "element" && (n.tag === "b" || n.tag === "i")) strongish.push(n);
    });
    expect(strongish.map((e) => e.tag)).toEqual(["b", "i"]);
    expect(textOf(strongish[0]!.children)).toBe("bold italic");
  });

  it("handles <details><summary> wrapping Markdown blocks", () => {
    const md = "<details>\n<summary>Notes</summary>\n\nA **bold** note.\n\n</details>";
    const doc = parseDocument(md, "markdown");
    const details = doc.nodes.find((n): n is DocElement => n.type === "element" && n.tag === "details");
    expect(details).toBeTruthy();
    expect(textOf(details!.children)).toContain("Notes");
    expect(textOf(details!.children)).toContain("bold");
  });

  const topLevelTags = (md: string): string[] =>
    parseDocument(md, "markdown").nodes.map((n) => (n.type === "element" ? n.tag : n.type));

  it("ends <details> at a closing tag in a later HTML block", () => {
    const open = "<details><summary>Notes</summary>\n\n";
    expect(topLevelTags(`${open}**note**\n\n</details>\n\n## Next\n\nBody`)).toEqual(["details", "h2", "p"]);
    expect(topLevelTags(`${open}note</details>\n\n## Next`)).toEqual(["details", "h2"]);
    expect(topLevelTags(`${open}- one\n- two\n</details>\n\n## Next`)).toEqual(["details", "h2"]);
    expect(topLevelTags(`${open}one\n\n</details>\n\n${open}two\n\n</details>\n\n## Next`)).toEqual(["details", "details", "h2"]);
  });

  it("nests <details> split across HTML blocks", () => {
    const md = [
      "<details><summary>Outer</summary>", "<details><summary>Inner</summary>", "inner text", "</details>",
      "outer text", "</details>", "## Next",
    ].join("\n\n");
    const doc = parseDocument(md, "markdown");
    expect(topLevelTags(md)).toEqual(["details", "h2"]);
    const outer = doc.nodes[0] as DocElement;
    expect(outer.children.flatMap((n) => (n.type === "element" ? [n.tag] : []))).toEqual(["summary", "details", "p"]);
    const inner = outer.children.find((n): n is DocElement => n.type === "element" && n.tag === "details")!;
    expect(textOf(inner.children)).toContain("inner text");
    expect(textOf(inner.children)).not.toContain("outer text");
  });

  it("keeps HTML opened inside a quote, list or table cell from affecting what follows", () => {
    expect(topLevelTags("> <details><summary>Q</summary>\n>\n> quoted\n\n## Next")).toEqual(["blockquote", "h2"]);
    expect(topLevelTags("- <details><summary>Q</summary>\n\n  item\n\n## Next")).toEqual(["ul", "h2"]);
    expect(topLevelTags("<details>\n\n| a | b |\n| --- | --- |\n| x </details> | y |\n\n</details>\n\n## Next")).toEqual(["details", "h2"]);
  });

  it("drops split dangerous blocks without hiding the content after them", () => {
    const text = (md: string) => textOf(parseDocument(md, "markdown").nodes);
    const closed = text("<form>\n\nsecret\n\n</form>\n\n## After");
    expect(closed).toContain("After");
    expect(closed).not.toContain("secret");
    expect(text("<form>\n\nsecret</form>\n\nAfter")).toBe("After");
    expect(text("Before\n\n<form>\n\nHidden form content")).toBe("Before");
    expect(text('<div class="unfinished\n\n<p>Second</p>\n\nAfter')).toContain("SecondAfter");
  });

  it("falls back to plain text on deeply nested pathological blockquotes without throwing", () => {
    const evil = "> ".repeat(6000) + "deep text";
    const doc = parseDocument(evil, "markdown");
    expect(doc.nodes.length).toBeGreaterThan(0);
    expect(textOf(doc.nodes)).toContain("deep text");
  });

  it("parses the built-in sample cleanly with zero stripped media or errors", () => {
    const doc = parseDocument(SAMPLE_MARKDOWN, "auto");
    expect(doc.format).toBe("markdown");
    expect(doc.stats.removedMedia).toBe(0);
    expect(doc.stats.strippedDangerous).toBe(0);
    expect(doc.stats.words).toBeGreaterThan(150);
  });
});

describe("read-parse: HTML sanitization & security invariants", () => {
  it("strips dangerous elements with content and neutralizes hostile attributes/URLs", () => {
    const hostile = `
      <!doctype html>
      <html>
        <head><title>Safe Title</title><style>body{display:none}</style><script>alert(1)</script></head>
        <body>
          <h1 id="intro" onclick="alert(2)" style="color:red">Welcome</h1>
          <p class="x" onmouseover="alert(3)">
            <a href="javascript:alert(4)">Bad JS link</a>
            <a href="data:text/html,<script>alert(5)</script>">Bad data link</a>
            <a href="/relative/path">Relative link</a>
            <a href="https://example.com/article?a=1">Good link</a>
            <a href="#intro">Jump to intro</a>
          </p>
          <iframe src="https://evil.example"></iframe>
          <svg onload="alert(6)"><script>alert(7)</script></svg>
          <form action="https://evil.example"><input value="secret"><button>Send</button></form>
          <img src="https://tracker.example/pixel.png" alt="Chart">
          <video src="https://tracker.example/clip.mp4" title="Clip"></video>
        </body>
      </html>
    `;
    const doc = parseDocument(hostile, "html");
    expect(doc.title).toBe("Safe Title");
    expect(doc.stats.strippedDangerous).toBeGreaterThanOrEqual(4);
    expect(doc.stats.removedMedia).toBe(2);

    const elements: DocElement[] = [];
    const media: DocMediaPlaceholder[] = [];
    walk(doc.nodes, (n) => {
      if (n.type === "element") elements.push(n);
      if (n.type === "media") media.push(n);
    });

    // No dangerous tags or attributes survived
    const tags = new Set(elements.map((e) => e.tag));
    for (const forbidden of ["script", "style", "iframe", "svg", "form", "input", "button", "img", "video"]) {
      expect(tags.has(forbidden as never)).toBe(false);
    }
    for (const el of elements) {
      for (const k of Object.keys(el.attrs)) {
        expect(k).not.toMatch(/^on/i);
        expect(["style", "class", "srcset", "name"]).not.toContain(k);
      }
    }

    // Only safe links survived as <a>, while unsafe/relative kept their readable text
    const links = elements.filter((e) => e.tag === "a");
    expect(links.map((a) => a.attrs.href)).toEqual([
      "https://example.com/article?a=1",
      "#doc-1",
    ]);
    const text = textOf(doc.nodes);
    expect(text).toContain("Bad JS link");
    expect(text).toContain("Bad data link");
    expect(text).toContain("Relative link");
    expect(text).not.toContain("alert(1)");
    expect(text).not.toContain("display:none");

    // Remote media became placeholders with zero remote img/video nodes
    expect(media).toEqual([
      { kind: "image", type: "media", alt: "Chart", href: "https://tracker.example/pixel.png", host: "tracker.example" },
      { kind: "video", type: "media", alt: "Clip", href: "https://tracker.example/clip.mp4", host: "tracker.example" },
    ]);
  });

  it("keeps source IDs and heading text out of internal URLs while resolving forward links", () => {
    const doc = parseDocument(
      '<p><a href="#private-heading">heading</a><a href="#draft_id">alias</a><a href="#secret">note</a></p>' +
      '<h2 id="draft_id">Private heading</h2><p id="secret">Note</p><h2>Private heading</h2>',
      "html",
    );
    const ids: string[] = [];
    const links: string[] = [];
    walk(doc.nodes, (node) => {
      if (node.type !== "element") return;
      if (node.attrs.id) ids.push(node.attrs.id);
      if (node.tag === "a") links.push(node.attrs.href!);
    });
    expect(ids).toEqual(["doc-1", "doc-2", "doc-3"]);
    expect(links).toEqual(["#doc-1", "#doc-1", "#doc-2"]);
  });

  it("allows base64 raster data: images but blocks svg data: images", () => {
    const png1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const svgData = "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+";
    const doc = parseDocument(`<p><img src="${png1x1}" alt="Dot"><img src="${svgData}" alt="Bad SVG"></p>`, "html");

    const imgs: DocElement[] = [];
    const media: DocMediaPlaceholder[] = [];
    walk(doc.nodes, (n) => {
      if (n.type === "element" && n.tag === "img") imgs.push(n);
      if (n.type === "media") media.push(n);
    });
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.attrs.src).toBe(png1x1);
    expect(imgs[0]!.attrs.alt).toBe("Dot");
    expect(media).toHaveLength(1);
    expect(media[0]!.alt).toBe("Bad SVG");
    expect(media[0]!.href).toBeNull();
  });

  it("caps nesting depth and rejects inputs over 1 MB", () => {
    const deepHtml = "<blockquote>".repeat(MAX_TREE_DEPTH + 20) + "<p>Leaf</p>" + "</blockquote>".repeat(MAX_TREE_DEPTH + 20);
    const doc = parseDocument(deepHtml, "html");
    let maxSeen = 0;
    walk(doc.nodes, (_n, d) => {
      if (d > maxSeen) maxSeen = d;
    });
    expect(maxSeen).toBeLessThanOrEqual(MAX_TREE_DEPTH);
    expect(textOf(doc.nodes)).toContain("Leaf");

    const oversized = "a".repeat(MAX_INPUT_BYTES + 10);
    expect(() => parseDocument(oversized, "markdown")).toThrow(InputTooLargeError);
  });

  it("preserves paragraph boundaries when unwrapping adjacent <div>/<section> blocks without double-wrapping <p>", () => {
    const doc = parseDocument("<div>First block</div><div>Second block</div><section><p>Third</p></section>", "html");
    const paras = doc.nodes.filter((n): n is DocElement => n.type === "element" && n.tag === "p");
    expect(paras).toHaveLength(3);
    expect(paras.map((p) => textOf(p.children))).toEqual(["First block", "Second block", "Third"]);
    expect(doc.stats.words).toBe(5);
  });

  it("counts words accurately across inline formatting without inflating splits", () => {
    const doc = parseDocument("Hello **bold**, [link](https://example.com). foo`x`bar", "markdown");
    expect(doc.stats.words).toBe(4);
  });

  it("does not drop content after void drop tags like <input> or <source> inside Markdown HTML blocks", () => {
    const md = "Intro\n\n<input type=checkbox>\n\n## After\n\nTrailing text.\n\n<picture><source srcset=\"a.webp\"><img src=\"https://example.com/logo.png\" alt=\"Logo\"></picture>";
    const doc = parseDocument(md, "markdown");
    const text = textOf(doc.nodes);
    expect(text).toContain("Intro");
    expect(text).toContain("After");
    expect(text).toContain("Trailing text.");
    const media: DocMediaPlaceholder[] = [];
    walk(doc.nodes, (n) => {
      if (n.type === "media") media.push(n);
    });
    expect(media).toHaveLength(1);
    expect(media[0]!.alt).toBe("Logo");
  });

  it("closes split <p align=center> before subsequent headings and blocks", () => {
    const md = '<p align="center">\n\n![Logo](https://example.com/l.png)\n\n</p>\n\n## After\n\nBody paragraph.';
    const doc = parseDocument(md, "markdown");
    const topTags = doc.nodes.filter((n): n is DocElement => n.type === "element").map((e) => e.tag);
    expect(topTags).toContain("h2");
    const h2 = doc.nodes.find((n): n is DocElement => n.type === "element" && n.tag === "h2");
    expect(h2).toBeTruthy();
    expect(textOf(h2!.children)).toBe("After");
    expect(textOf(doc.nodes)).toContain("Body paragraph.");
  });

  it("decodes link href entities and uses strict HTML entity decoding in prose", () => {
    const md = "Query ?a=1&copy=2 and &copy; 2026 and [Link](https://example.com/?a=1&amp;b=2)";
    const doc = parseDocument(md, "markdown");
    const text = textOf(doc.nodes);
    expect(text).toContain("?a=1&copy=2");
    expect(text).toContain("© 2026");
    let href = "";
    walk(doc.nodes, (n) => {
      if (n.type === "element" && n.tag === "a") href = n.attrs.href ?? "";
    });
    expect(href).toBe("https://example.com/?a=1&b=2");
  });

  it("keeps truncated content inside unwrapped <div> and wraps loose root text + separates <div> inside <a>", () => {
    const many = "<div>" + "a<br>".repeat(13_000) + "</div>";
    const trunc = parseDocument(many, "html");
    expect(trunc.stats.truncated).toBe(true);
    expect(trunc.nodes.length).toBeGreaterThan(0);

    const linked = parseDocument('<a href="https://example.com"><div>Title</div><div>Sub</div></a>', "html");
    expect(textOf(linked.nodes)).toBe("Title Sub");
    expect(linked.stats.words).toBe(2);

    const loose = parseDocument("<body>Loose intro<p>Second paragraph</p></body>", "html");
    const paras = loose.nodes.filter((n): n is DocElement => n.type === "element" && n.tag === "p");
    expect(paras).toHaveLength(2);
    expect(paras.map((p) => textOf(p.children))).toEqual(["Loose intro", "Second paragraph"]);
  });

  it("handles pathological Markdown, deeply nested unknown HTML, and huge clipboard brackets quickly", () => {
    const t0 = performance.now();
    const evilMd = "*a ".repeat(10_000);
    const mdDoc = parseDocument(evilMd, "markdown");
    expect(mdDoc.stats.fallbackPlainText).toBe(true);
    expect(mdDoc.nodes.length).toBeGreaterThan(0);

    const deepUnknown = "<x>".repeat(40_000) + "leaf" + "</x>".repeat(40_000);
    const htmlDoc = parseDocument(deepUnknown, "html");
    expect(textOf(htmlDoc.nodes)).toContain("leaf");

    const brackets = "[".repeat(100_000);
    expect(pickClipboardContent(brackets, "<p>hi</p>").format).toBe("html");
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
