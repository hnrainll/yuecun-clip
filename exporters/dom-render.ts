import type { Block, InlineNode, ReadingDocument, TextColor } from "../core/ir";
import { readableAccent } from "./typography";

function setReadingAccent(element: HTMLElement, color: TextColor): void {
  element.setAttribute("data-reader-accent", "");
  element.style.setProperty("--reader-accent-light", readableAccent(color));
  element.style.setProperty("--reader-accent-dark", readableAccent(color, [21, 32, 43]));
}

export interface DomRenderOptions {
  doc?: Document;
  includePostHeader?: boolean;
  assetUrlMap?: ReadonlyMap<string, string>;
  omitImageLoadHints?: boolean;
}

function renderInlines(
  nodes: readonly InlineNode[],
  doc: Document,
  options: DomRenderOptions,
): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        if (!node.color && !node.fontScale) {
          fragment.append(doc.createTextNode(node.text));
          break;
        }
        const span = doc.createElement("span");
        span.textContent = node.text;
        if (node.color) setReadingAccent(span, node.color);
        if (node.fontScale) {
          span.style.fontSize = `calc(var(--reader-font-size, 17px) * ${node.fontScale})`;
          span.style.lineHeight = "1.15";
        }
        fragment.append(span);
        break;
      case "break":
        fragment.append(doc.createElement("br"));
        break;
      case "image": {
        const image = doc.createElement("img");
        image.src = options.assetUrlMap?.get(node.url) ?? node.url;
        image.alt = node.alt;
        if (!options.omitImageLoadHints) {
          image.loading = "eager";
          image.decoding = "sync";
        }
        fragment.append(image);
        break;
      }
      case "link": {
        const anchor = doc.createElement("a");
        if (node.href) anchor.href = node.href;
        anchor.append(renderInlines(node.children, doc, options));
        fragment.append(anchor);
        break;
      }
      case "mark": {
        const element = doc.createElement(node.mark);
        element.append(renderInlines(node.children, doc, options));
        fragment.append(element);
        break;
      }
    }
  }
  return fragment;
}

function formatQuotedPost(quote: HTMLQuoteElement, sourceUrl: string, doc: Document): void {
  quote.cite = sourceUrl;
  quote.className = "x-pdf-quoted-post";

  const source = doc.createElement("a");
  source.className = "x-pdf-quoted-post-source";
  source.href = sourceUrl;
  source.textContent = "查看原帖";
  source.target = "_blank";
  source.rel = "noopener noreferrer";

  const [author, handle, date] = Array.from(quote.children);
  const dateLink =
    date instanceof HTMLAnchorElement
      ? date
      : date?.querySelector<HTMLAnchorElement>(":scope > a:only-child");
  // X can render the date as either a link inside a paragraph or a link around one.
  const dateOnly =
    date?.tagName === "P" ||
    (date === dateLink &&
      (!date?.firstElementChild ||
        (date.children.length === 1 && date.firstElementChild.tagName === "P")));
  if (
    author?.tagName === "P" &&
    !author.querySelector("img, br") &&
    handle?.tagName === "P" &&
    /^@[\w]+$/.test(handle.textContent.trim()) &&
    date &&
    dateOnly &&
    dateLink?.href === source.href &&
    !date.querySelector("img, br") &&
    date.textContent.trim() === dateLink.textContent.trim()
  ) {
    const byline = doc.createElement("div");
    byline.className = "x-pdf-quoted-post-byline";
    const dateLabel = doc.createElement("p");
    dateLabel.textContent = date.textContent.trim();
    date.remove();
    quote.prepend(byline);
    byline.append(author, handle, dateLabel, source);
  } else {
    quote.append(source);
  }
}

function renderBlock(block: Block, doc: Document, options: DomRenderOptions): HTMLElement {
  switch (block.type) {
    case "paragraph": {
      const p = doc.createElement("p");
      if (block.align) {
        p.style.textAlign = block.align;
        p.dataset.readerAlign = block.align;
      }
      p.append(renderInlines(block.children, doc, options));
      return p;
    }
    case "heading": {
      const h = doc.createElement(`h${block.level}`);
      if (block.align) {
        h.style.textAlign = block.align;
        h.dataset.readerAlign = block.align;
      }
      h.append(renderInlines(block.children, doc, options));
      return h;
    }
    case "list": {
      const list = doc.createElement(block.ordered ? "ol" : "ul");
      if (block.ordered && block.start !== undefined) {
        list.setAttribute("start", String(block.start));
      }
      for (const item of block.items) {
        const li = doc.createElement("li");
        li.append(renderBlocksToFragment(item.blocks, doc, options));
        list.append(li);
      }
      return list;
    }
    case "blockquote": {
      const quote = doc.createElement("blockquote");
      quote.append(renderBlocksToFragment(block.blocks, doc, options));
      if (block.sourceUrl) formatQuotedPost(quote, block.sourceUrl, doc);
      return quote;
    }
    case "code": {
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      if (block.background) {
        pre.setAttribute("data-code-surface", "");
        pre.style.backgroundColor = `rgb(${block.background.join(", ")})`;
        pre.style.color = readableAccent(block.foreground ?? [36, 48, 59], block.background);
      }
      if (block.runs) {
        for (const { text, color } of block.runs) {
          if (!color) {
            code.append(text);
            continue;
          }
          const span = doc.createElement("span");
          span.textContent = text;
          if (block.background) span.style.color = readableAccent(color, block.background);
          else setReadingAccent(span, color);
          code.append(span);
        }
      } else {
        code.textContent = block.text;
      }
      pre.append(code);
      return pre;
    }
    case "figure": {
      const figure = doc.createElement("figure");
      if (block.layout) figure.dataset.layout = block.layout;
      for (const item of block.content) {
        figure.append(
          item.type === "block"
            ? renderBlock(item.block, doc, options)
            : renderInlines([item], doc, options),
        );
      }
      if (block.caption && block.caption.length > 0) {
        const caption = doc.createElement("figcaption");
        caption.append(renderBlocksToFragment(block.caption, doc, options));
        figure.append(caption);
      }
      return figure;
    }
    case "divider":
      return doc.createElement("hr");
    case "table": {
      const table = doc.createElement("table");
      for (const section of block.sections) {
        const sectionEl = doc.createElement(section.kind);
        for (const row of section.rows) {
          const tr = doc.createElement("tr");
          for (const cell of row.cells) {
            const cellEl = doc.createElement(cell.header ? "th" : "td");
            if (cell.colspan && cell.colspan > 0) {
              cellEl.setAttribute("colspan", String(cell.colspan));
            }
            if (cell.rowspan && cell.rowspan > 0) {
              cellEl.setAttribute("rowspan", String(cell.rowspan));
            }
            cellEl.append(renderBlocksToFragment(cell.blocks, doc, options));
            tr.append(cellEl);
          }
          sectionEl.append(tr);
        }
        table.append(sectionEl);
      }
      return table;
    }
    case "link-block": {
      const anchor = doc.createElement("a");
      if (block.href) anchor.href = block.href;
      anchor.append(renderBlocksToFragment(block.blocks, doc, options));
      return anchor;
    }
  }
}

export function renderBlocksToFragment(
  blocks: readonly Block[],
  doc: Document = document,
  options: DomRenderOptions = {},
): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  for (const block of blocks) {
    fragment.append(renderBlock(block, doc, options));
  }
  return fragment;
}

export function renderDocumentToDom(
  reading: ReadingDocument,
  options: DomRenderOptions = {},
): HTMLDivElement {
  const doc = options.doc ?? document;
  const includePostHeader = options.includePostHeader ?? true;
  const root = doc.createElement("div");

  if (reading.cover.length > 0) {
    root.append(renderBlocksToFragment(reading.cover, doc, options));
  }

  if (reading.kind !== "post" || includePostHeader) {
    const heading = doc.createElement("h1");
    heading.textContent = reading.heading ?? reading.title;
    root.append(heading);

    if (reading.meta.length > 0) {
      const meta = doc.createElement("p");
      meta.className = "x-pdf-meta";
      meta.textContent = reading.meta.join(" · ");
      root.append(meta);
    }
  }

  if (reading.blocks.length > 0) {
    const prose = doc.createElement("div");
    prose.className = reading.preserveWhitespace ? "x-pdf-tweet-text" : "x-pdf-body";
    prose.append(renderBlocksToFragment(reading.blocks, doc, options));
    root.append(prose);
  }

  if (reading.media.length > 0) {
    root.append(renderBlocksToFragment(reading.media, doc, options));
  }

  const footer = doc.createElement("p");
  footer.className = "x-pdf-source";
  const link = doc.createElement("a");
  link.href = reading.sourceUrl;
  link.textContent = reading.sourceUrl;
  footer.append("查看原文：", link);
  root.append(footer);

  return root;
}
