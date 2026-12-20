import type { TextColor } from "../core/ir";

function luminance(color: TextColor): number {
  const [red = 0, green = 0, blue = 0] = color.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

export function readableAccent(color: TextColor, surface: TextColor = [255, 255, 255]): string {
  const background = luminance(surface);
  const endpoint = background > 0.179 ? 0 : 255;
  const candidate = (amount: number): TextColor => [
    Math.round(color[0] + (endpoint - color[0]) * amount),
    Math.round(color[1] + (endpoint - color[1]) * amount),
    Math.round(color[2] + (endpoint - color[2]) * amount),
  ];
  for (let step = 0; step <= 20; step += 1) {
    const adjusted = candidate(step / 20);
    const foreground = luminance(adjusted);
    const contrast =
      (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
    if (contrast >= 4.5) return `rgb(${adjusted.join(", ")})`;
  }
  return `rgb(${endpoint}, ${endpoint}, ${endpoint})`;
}

// Shared reading typography. Exporters own only the page shell and pagination.
export function readingCss(scope: string): string {
  return `
    ${scope} {
      --reader-text: #24303b;
      --reader-muted: #637485;
      --reader-border: #dce3e8;
      --reader-link: #1769aa;
      color: var(--reader-text);
      font: var(--reader-font-size, 17px)/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      overflow-wrap: anywhere;
      text-align: left;
    }
    ${scope}, ${scope} * { box-sizing: border-box; }
    ${scope} :where(*) { margin: 0; padding: 0; font: inherit; letter-spacing: normal; }
    ${scope} :where(p, ul, ol, blockquote, pre, figure, table, hr) { margin: 0 0 0.85em; }
    ${scope} :where(p, ul, ol, blockquote, pre, figure, table):last-child { margin-bottom: 0; }
    ${scope} h1 { font-size: 1.9em; line-height: 1.35; font-weight: 700; margin: 0 0 0.55em; }
    ${scope} h2 { font-size: 1.4em; line-height: 1.4; font-weight: 700; margin: 1.65em 0 0.65em; }
    ${scope} h3 { font-size: 1.2em; line-height: 1.4; font-weight: 700; margin: 1.4em 0 0.6em; }
    ${scope} :where(h4, h5, h6) { font-size: 1.05em; line-height: 1.45; font-weight: 700; margin: 1.3em 0 0.6em; }
    ${scope} :where(h1, h2, h3, h4, h5, h6) { break-after: avoid; }
    ${scope} [data-reader-align="center"]:has(+ :is(h1,h2,h3,h4,h5,h6)[data-reader-align="center"]) {
      margin-bottom: 0.12em;
      break-after: avoid;
    }
    ${scope} [data-reader-align="center"] + :is(h1,h2,h3,h4,h5,h6)[data-reader-align="center"] {
      margin-top: 0;
    }
    ${scope} [data-reader-accent] { color: var(--reader-accent-light); }
    @media screen and (prefers-color-scheme: dark) {
      ${scope} [data-reader-accent] { color: var(--reader-accent-dark); }
    }
    ${scope} :where(ul, ol) { padding-left: 1.6em; }
    ${scope} li { margin: 0.25em 0; }
    ${scope} li > :where(ul, ol) { margin-top: 0.3em; }
    ${scope} :where(strong, b) { font-weight: 700; }
    ${scope} :where(em, i) { font-style: italic; }
    ${scope} :where(s, del) { text-decoration: line-through; }
    ${scope} u { text-decoration: underline; }
    ${scope} sup { vertical-align: super; font-size: 0.75em; }
    ${scope} sub { vertical-align: sub; font-size: 0.75em; }
    ${scope} a { color: var(--reader-link); text-decoration: underline; text-underline-offset: 3px; }
    ${scope} img { display: block; max-width: 100%; width: auto; height: auto; margin: 0 auto; object-fit: contain; break-inside: avoid; }
    ${scope} figure { break-inside: avoid; }
    ${scope} figcaption { color: var(--reader-muted); font-size: 0.85em; margin-top: 0.5em; }
    ${scope} figure[data-layout="thumbnail"] {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      gap: 0.8em;
      padding: 0.7em 0.85em;
      border: 1px solid var(--reader-border);
      border-radius: 10px;
    }
    ${scope} figure[data-layout="thumbnail"] > img {
      width: 4em;
      height: 4em;
      object-fit: cover;
      border-radius: 6px;
    }
    ${scope} figure[data-layout="thumbnail"] > figcaption {
      grid-column: 2;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 0.12em 0.75em;
      margin: 0;
      color: inherit;
    }
    ${scope} figure[data-layout="thumbnail"] > figcaption > p { grid-column: 1; margin: 0; }
    ${scope} figure[data-layout="thumbnail"] > figcaption:only-child { grid-column: 1 / -1; }
    ${scope} figure[data-layout="thumbnail"] > figcaption > p:first-child:not(:has(strong)) { color: var(--reader-muted); }
    ${scope} figure[data-layout="thumbnail"] > figcaption > p:has(> a) {
      grid-column: 2;
      grid-row: 1 / span 3;
      white-space: nowrap;
    }
    @media (max-width: 420px) {
      ${scope} figure[data-layout="thumbnail"] > figcaption { grid-template-columns: 1fr; }
      ${scope} figure[data-layout="thumbnail"] > figcaption > p:has(> a) { grid-area: auto / 1; }
    }
    ${scope} a[href^="https://www.bilibili.com/video/"]:has(> figure > figcaption) {
      display: block;
      margin-bottom: 0.85em;
      break-inside: avoid;
    }
    ${scope} a[href^="https://www.bilibili.com/video/"] > figure:has(> figcaption) {
      margin: 0;
      border: 1px solid var(--reader-border);
      border-radius: 10px;
      overflow: hidden;
    }
    ${scope} a[href^="https://www.bilibili.com/video/"] > figure:has(> figcaption) > img {
      width: 100%;
    }
    ${scope} a[href^="https://www.bilibili.com/video/"] > figure > figcaption {
      margin: 0;
      padding: 0.65em 0.85em;
      color: inherit;
    }
    ${scope} blockquote { padding-left: 1em; border-left: 3px solid var(--reader-border); color: var(--reader-muted); }
    ${scope} .x-pdf-quoted-post { padding: 0.85em 1em; border: 1px solid var(--reader-border); border-radius: 10px; color: inherit; font-size: 0.9em; }
    ${scope} .x-pdf-quoted-post :where(p, figure) { margin-bottom: 0.4em; }
    ${scope} .x-pdf-quoted-post img { max-height: 12em; margin-left: 0; border-radius: 6px; }
    ${scope} .x-pdf-quoted-post img[alt="Article cover image" i] { width: 100%; max-height: none; }
    ${scope} .x-pdf-quoted-post-byline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2em 0.65em; margin-bottom: 0.65em; color: var(--reader-muted); }
    ${scope} .x-pdf-quoted-post-byline > p { margin: 0; }
    ${scope} .x-pdf-quoted-post-byline > p:first-child { color: var(--reader-text); }
    ${scope} .x-pdf-quoted-post-source { display: inline-block; font-size: 0.9em; }
    ${scope} .x-pdf-quoted-post-byline > .x-pdf-quoted-post-source { margin-inline-start: auto; }
    ${scope} :where(pre, code) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
    ${scope} pre { white-space: pre-wrap; tab-size: 4; padding: 0.85em; background: #8881; }
    ${scope} pre code { font-size: 1em; }
    ${scope} pre[data-code-surface] {
      border-radius: 6px;
      text-align: left;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    ${scope} table { width: 100%; border-collapse: collapse; }
    ${scope} :where(th, td) { padding: 0.4em 0.6em; border: 1px solid var(--reader-border); vertical-align: top; }
    ${scope} th { font-weight: 700; }
    ${scope} hr { border: 0; border-top: 1px solid var(--reader-border); }
    ${scope} .x-pdf-meta { color: var(--reader-muted); font-size: 0.85em; margin-bottom: 1.15em; }
    ${scope} .x-pdf-tweet-text { white-space: pre-wrap; }
    ${scope} .x-pdf-source { border-top: 1px solid var(--reader-border); padding-top: 1em; margin-top: 2em; color: var(--reader-muted); font-size: 0.8em; }
  `;
}
