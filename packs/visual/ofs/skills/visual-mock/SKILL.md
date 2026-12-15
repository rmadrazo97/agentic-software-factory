---
name: visual-mock
description: Builds one self-contained static HTML page that shows what a feature would look like and do - the key screen or states, with made-up sample data - so people can react before it is built. Inline CSS only, no scripts, nothing loaded from anywhere, light and dark themes.
---
# Mock

Make one HTML page that lets someone see the feature without reading the brief. It is a picture
with structure, not a prototype: it shows the screen, the states that matter and the words the
person will read. It never runs code and never loads anything.

## What to show
- The main screen or component of the change, as the person using the product would see it.
- The states that matter, side by side or stacked, each with a short heading: for example empty,
  filled, error, and success. Before and after, when the change alters an existing screen.
- Real words: button labels, messages, empty states, errors. Made-up sample data only, clearly
  fake ("Ada Example", "Order 1234"). No real names, emails, keys, hosts or customer data.
- A small "Mock: not the real product" label at the top, so nobody mistakes it for a screenshot.
- Behaviour you cannot show statically goes in a one-line caption under the state: "Tapping Pay
  shows this spinner, then the receipt".

## How to build it
- One file: `<!doctype html>`, `<html lang="en">`, a `<title>`, and one `<style>` block in `<head>`.
  Inline `style="..."` attributes are fine too.
- Light and dark: set colours as CSS custom properties on `:root`, and override them in
  `@media (prefers-color-scheme: dark)`. Give `body` an explicit background and text colour.
- Readable on a phone: a fluid layout (`max-width` plus percentages or flex/grid), no horizontal
  scroll at 360px wide, system fonts (`font-family: system-ui, sans-serif`).
- Icons and pictures as inline `<svg>` shapes (`path`, `rect`, `circle`, `text`, gradients), or a
  CSS `background-image: url(data:image/...)`. No `<img src>`, not even a `data:` one.
- Links are plain text styled as links: an `<a>` with a class and no `href` at all.
- Plain elements only: text, headings, lists, tables, sections, `button`, `input`, `select`,
  `textarea`, `details`, `progress`, `svg`. Attributes: `class`, `id`, `style`, `role`, `aria-*`,
  `data-*`, `title`, `lang` and the form and SVG attributes that describe how a thing looks
  (`type`, `value`, `placeholder`, `checked`, `disabled`, `width`, `height`, `viewBox`, `fill`, ...).
- Character references: numeric (`&#8594;`) or the common named ones (`&amp;`, `&lt;`, `&gt;`,
  `&quot;`, `&nbsp;`, `&copy;`, `&mdash;`, `&hellip;`, `&rarr;`, ...). Or just type the character.

## Output contract
- Kind `html`, name `mock`. When your output has a `visuals` list, add
  `{"kind": "html", "name": "mock", "body": "<the page>"}` to it. Otherwise write the file
  `mock.html`.
- At most 60 KB (UTF-8 bytes) for the whole page.
- Refused, and the whole page is dropped, if it contains any of:
  - `<script`, or any `on...=` event handler attribute (`onclick=`, `onload=`, ...);
  - a `javascript:` URL, however it is spelled;
  - any `src`, `href`, `srcset`, `xlink:href`, `action`, `formaction`, `poster` or `background`
    attribute, or another URL attribute, whatever its value (`https:`, `//`, `#` and `data:` alike);
  - `<iframe`, `<frame`, `<object`, `<embed`, `<link`, `<meta`, `<base`, `<form`, `<video`,
    `<audio`, `<canvas`, `<use`, `<image`, `<foreignObject` or any other element that is not plain
    content, and any attribute not listed above (no `target`, no `xmlns:xlink`);
  - `@import`, `image-set(`, or `url(...)` to anything but a `data:image/` URL;
  - a named character reference other than the common ones (spell the character instead).
  These are read after character references and CSS escapes are decoded.
- The page is shown in a sandboxed frame that blocks scripts and every network request, so
  anything that needs either would not work anyway.

## Skeleton
```html
<!doctype html>
<html lang="en">
<head>
<title>Pay now: mock</title>
<style>
  :root { --bg: #ffffff; --fg: #1f2328; --card: #f6f8fa; --accent: #2563eb; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0d1117; --fg: #e6edf3; --card: #161b22; --accent: #60a5fa; }
  }
  body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font-family: system-ui, sans-serif; }
  .state { background: var(--card); border-radius: 8px; padding: 16px; margin: 12px 0; max-width: 480px; }
  .tag { font-size: 12px; opacity: .7; }
  button { background: var(--accent); color: #fff; border: 0; border-radius: 6px; padding: 8px 14px; }
</style>
</head>
<body>
  <p class="tag">Mock: not the real product</p>
  <section class="state"><h2>Unpaid invoice</h2><p>Order 1234, due today.</p><button>Pay now</button></section>
  <section class="state"><h2>Paid</h2><p>Receipt sent to ada@example.com.</p></section>
</body>
</html>
```
