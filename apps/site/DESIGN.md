# A reference for reading on screens

Someone arriving with a question should be able to find a study, understand its limits and try the relevant adjustment. The two opening actions give research priority and keep the live lab one tap away. Installation follows the examples.

## Sequence

| Section | Layout and marker | What the reader can do |
| --- | --- | --- |
| Opening | Light split, highlight | Choose evidence or the lab. Compare three original drawings of a lowercase g against fixed guides. |
| Research index | Light split, citation | Scan five questions beside the current claim, source and gap counts. Open a short answer and follow each finding to its source. |
| Live lab | Dark chapter, highlight | Read a short passage. Adjust width, size and leading. Compare the median with the distribution in the margin. |
| Page checks | Light split, proof mark | Inspect the page and distinguish a measured failure from a review request, guidance or a pass. |
| Layout comparison | Light panel, neutral media stage, highlight | Move the divider across two captures. Compare effects on phone line length and desktop article height, then open the method. |
| Toolkit | Light split, citation | See a close-up of the real workbench and expand the route for a particular task. |
| Quick start | Dark chapter, highlight | Choose where the CLI runs (in a project, globally or without installing), then copy its commands in order. |
| FAQ | Light split, proof mark | Check coverage, privacy and the limits of a verdict. |

The evidence index works without JavaScript. Topic links lead to compact lists. Each claim retains its stable URL. The title, scope and limitations come before the disclosure containing study details and citations. Related findings appear by title outside the disclosure. Each record links back to its topic, the index and the home page.

The ephemeral reader (`/read/`) lets visitors paste or drop Markdown or HTML and read it in a clean column using the site's light and dark themes. Everything is parsed into a strict allowlist DOM locally with `connect-src 'none'`, zero persistence (reload or close clears the tab), and live line-length measurement with optional typography and theme controls.

## Identity

Each section label pairs a folio with an editing mark.

- **Highlight** (lime `#d6f26b`) marks the opening, the live lab, the layout comparison and quick start. Labels use a flat fill with carbon ink so the inspector can measure them. The specimen stroke sits behind the upper bowl.
- **Citation** (blue `#3550c8`, `#93a8f4` on dark) marks evidence with a bracketed reference numeral and a hairline underline.
- **Proof mark** (red pencil `#b83a14`, `#ff8a6b` on dark) marks checks and limits with a wavy correction line.

The neutral colours echo warm paper and carbon ink. Display titles and large headings are set in self-hosted **Literata** (`--book`) and turn italic where the ink softens, so the headline demonstrates continuous text. Body copy, signage, navigation and pills use self-hosted **Atkinson Hyperlegible Next** (`--sign`); large display figures use the system UI face (`--figure`) at 600 (500 on dark) with near-zero tracking, and compact live readouts and numeric table cells use monospace (`--mono`).

## Layout and reading hierarchy

- Full-width sections use a 6px gutter, a 14px radius and padding from 24px to 56px. Desktop splits use 46 and 50 fractional units separated by one panel padding. Internal rows share 1px rules.
- The first phrase of a heading carries the main idea. The second is italic at 52–61% ink over the panel. Heading sizes start at 2rem, with a larger opening statement. Body copy uses Atkinson Hyperlegible Next at 16–18px, 1.5 line height and a maximum width of 50ch. Evidence records allow 52ch. The inspector checks the rendered line lengths because a CSS ch unit measures the width of the digit zero. Static display stats use proportional lining numerals with muted units and arrows; live readouts and numeric table cells use monospace tabular numerals; numbers in prose stay in the body font.
- Solid pills mark the main route. Secondary actions sit on a neutral wash. Colour is paired with a label, a symbol or a numeric reading. The [palette](../../docs/palette.md) defines the two system themes and contrast targets.
- At 940px the measurement controls move below the passage. At 680px the navigation takes its own row and the split sections stack in reading order. At 375px the buttons keep their text and drop decorative arrows. The footer retains the repository link at every width.

## Interaction and state

**Same letter, different construction.** Previous and next are native buttons. They cycle through double-storey, single-storey and italic g. The caption announces the choice. There is no autoplay, and the reader's settings stay untouched.

**A passage that measures itself.** The drag handle and keyboard range share one width value. The range adjusts to the available space and type size at every screen width. Reset restores the original settings within that space. The chart excludes paragraph endings from the median. Readers can follow the line-height question to the underlying evidence.

X-ray and spacing checks expose pressed state. X-ray samples the lightest and darkest text within each block and reports its lowest estimated contrast. Escape closes X-ray. Copy controls announce success or give a manual fallback. Reduced motion removes transitions, and increased contrast restores solid secondary headings. Use the [interaction review guide](../../docs/interaction-design.md) to test whether readers can complete these tasks independently.
