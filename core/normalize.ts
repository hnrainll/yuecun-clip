import type {
  AssetRef,
  Block,
  CodeBlock,
  FigureBlock,
  InlineMark,
  InlineNode,
  ListItem,
  TableCell,
  TableRow,
  TableSection,
  TextColor,
} from "./ir";

// Site-agnostic semantic normalizer: live DOM -> sanitized semantic DOM -> pure Block AST.
export type ImageKind = "content" | "emoji" | "skip";

export interface ContentOptions {
  preferLazyImages?: boolean;
  preserveWhitespace?: boolean;
  preserveParagraphAlignment?: boolean;
  preserveRenderedLineBreaks?: boolean;
  preserveAuthorTypography?: boolean;
  exclude?: HTMLElement;
  shouldSkip?: (element: HTMLElement) => boolean;
  usesNbspForCodeSpacing?: (element: HTMLElement) => boolean;
  replaceElement?: (element: HTMLElement) => HTMLElement | undefined;
  classifyImage?: (image: HTMLImageElement, url: string) => ImageKind;
  quoteSource?: (element: HTMLElement) => string | undefined;
}

export interface AssetCollector {
  register(url: string, alt: string): AssetRef;
  list(): AssetRef[];
}

export function createAssetCollector(): AssetCollector {
  const byUrl = new Map<string, AssetRef>();
  const ordered: AssetRef[] = [];
  return {
    register(url, alt) {
      const existing = byUrl.get(url);
      if (existing) return existing;
      const ref: AssetRef = { id: `asset-${ordered.length + 1}`, url, alt };
      byUrl.set(url, ref);
      ordered.push(ref);
      return ref;
    },
    list() {
      return [...ordered];
    },
  };
}

interface InheritedStyle {
  fontWeight: number;
  fontStyle: string;
  keepsNewlines: boolean;
  baseFontSize?: number;
  color?: TextColor;
  fontScale?: number;
  codeBaseColor?: string;
}

const DEFAULT_STYLE: InheritedStyle = {
  fontWeight: 400,
  fontStyle: "normal",
  keepsNewlines: false,
};

const SKIP_TAGS = new Set([
  "BUTTON",
  "SVG",
  "SCRIPT",
  "STYLE",
  "NAV",
  "ASIDE",
  "FORM",
  "INPUT",
  "VIDEO",
  "AUDIO",
  "IFRAME",
  "CANVAS",
  "NOSCRIPT",
  "TEMPLATE",
]);
const INLINE_TAGS = new Set([
  "A",
  "SPAN",
  "BR",
  "STRONG",
  "B",
  "EM",
  "I",
  "CODE",
  "SUP",
  "SUB",
  "S",
  "DEL",
  "U",
]);
const INLINE_MARK_TAGS = new Set<string>([
  "STRONG",
  "B",
  "EM",
  "I",
  "CODE",
  "SUP",
  "SUB",
  "S",
  "DEL",
  "U",
]);
const BLOCK_TAGS = new Set([
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "FIGURE",
  "FIGCAPTION",
  "HR",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TH",
  "TD",
]);
const SEMANTIC_BLOCK_SELECTOR = ["P", ...BLOCK_TAGS].join(",");
const HEADING_TAGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6"]);
const FLOW_TAGS = new Set(["DIV", "P", "SECTION", "ARTICLE", "HEADER", "FOOTER"]);
const TABLE_SECTION_TAGS = new Set(["THEAD", "TBODY", "TFOOT"]);

export function imageUrl(image: HTMLImageElement, options: ContentOptions = {}): string {
  const value =
    (options.preferLazyImages ? image.getAttribute("data-src") : "") ||
    image.currentSrc ||
    image.getAttribute("src") ||
    image.getAttribute("data-src");
  if (!value) return "";
  try {
    const url = new URL(value, location.href);
    return ["https:", "http:", "data:", "blob:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function appendImage(
  parent: HTMLElement,
  source: HTMLImageElement,
  options: ContentOptions = {},
): void {
  const url = imageUrl(source, options);
  if (!url) return;
  const kind = options.classifyImage?.(source, url) ?? "content";
  if (kind === "skip") return;
  if (kind === "emoji") {
    if (source.alt) parent.append(document.createTextNode(source.alt));
    return;
  }
  const image = document.createElement("img");
  image.src = url;
  image.alt = source.alt || "";
  image.loading = "eager";
  image.decoding = "sync";
  parent.append(image);
}

export function normalizeImageToFigure(
  source: HTMLImageElement,
  options: ContentOptions = {},
  assets: AssetCollector = createAssetCollector(),
): FigureBlock | null {
  const url = imageUrl(source, options);
  if (!url) return null;
  const kind = options.classifyImage?.(source, url) ?? "content";
  if (kind === "skip") return null;
  if (kind === "emoji") {
    return source.alt ? { type: "figure", content: [{ type: "text", text: source.alt }] } : null;
  }
  const alt = source.alt || "";
  const ref = assets.register(url, alt);
  return {
    type: "figure",
    content: [{ type: "image", assetId: ref.id, url: ref.url, alt }],
  };
}

function hasContent(element: HTMLElement): boolean {
  return (
    !!element.textContent?.replace(/[\s\u200b\ufeff]/g, "") || !!element.querySelector("img, hr")
  );
}

// Convert presentation-only emphasis to semantics before discarding source styles.
function wrapEmphasis(target: HTMLElement, tag: "strong" | "em"): void {
  const output = document.createDocumentFragment();
  let run = document.createElement(tag);
  const flush = () => {
    if (run.hasChildNodes()) output.append(run);
    run = document.createElement(tag);
  };
  for (const child of Array.from(target.childNodes)) {
    if (
      child instanceof HTMLElement &&
      (BLOCK_TAGS.has(child.tagName) || FLOW_TAGS.has(child.tagName))
    ) {
      flush();
      wrapEmphasis(child, tag);
      output.append(child);
    } else run.append(child);
  }
  flush();
  target.replaceChildren(output);
}

function parseFontWeight(value: string | undefined): number {
  if (!value) return 400;
  if (value === "bold" || value === "bolder") return 700;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 400;
}

function readInheritedStyle(style: CSSStyleDeclaration | null): InheritedStyle {
  return {
    fontWeight: parseFontWeight(style?.fontWeight),
    fontStyle: style?.fontStyle || "normal",
    keepsNewlines: /^(?:pre|pre-wrap|pre-line|break-spaces)$/.test(style?.whiteSpace ?? ""),
  };
}

function parseRgba(color: string): readonly [number, number, number, number] | undefined {
  const match = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/);
  if (!match) return;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) return;
  return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

let colorContext: CanvasRenderingContext2D | null | undefined;

function getColorContext(): CanvasRenderingContext2D | null {
  if (colorContext === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    colorContext = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
  }
  return colorContext;
}

function solidColor(color: string): TextColor | undefined {
  const parsed = parseRgba(color);
  if (parsed) return parsed[3] === 1 ? [parsed[0], parsed[1], parsed[2]] : undefined;
  if (!color) return;
  // Check the serialized CSS alpha before 8-bit canvas readback can round it up to 255.
  const alpha = color.match(/\/\s*([^\s)]+)\s*\)$/)?.[1];
  if (
    alpha !== undefined &&
    (alpha.endsWith("%") ? Number(alpha.slice(0, -1)) !== 100 : Number(alpha) !== 1)
  )
    return;
  const context = getColorContext();
  if (!context) return;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "rgba(0, 0, 0, 0)";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const pixels = context.getImageData(0, 0, 1, 1).data;
  if (pixels[3] !== 255) return;
  return [pixels[0]!, pixels[1]!, pixels[2]!];
}

function compositeOnWhite(color: string): TextColor | undefined {
  const rgba = parseRgba(color);
  if (rgba) {
    const [red, green, blue, alpha] = rgba;
    return [
      Math.round(red * alpha + 255 * (1 - alpha)),
      Math.round(green * alpha + 255 * (1 - alpha)),
      Math.round(blue * alpha + 255 * (1 - alpha)),
    ];
  }
  if (!color) return;
  // Use the browser's color conversion for CSS color spaces such as Display P3 and OKLCH.
  const context = getColorContext();
  if (!context) return;
  context.fillStyle = "white";
  context.fillRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const pixels = context.getImageData(0, 0, 1, 1).data;
  return [pixels[0]!, pixels[1]!, pixels[2]!];
}

function accentColor(color: string): TextColor | undefined {
  const channels = compositeOnWhite(color);
  if (channels && Math.max(...channels) - Math.min(...channels) >= 24) return channels;
}

function appendStyledText(
  parent: HTMLElement,
  text: string,
  color?: TextColor,
  fontScale?: number,
): void {
  if (!text.trim() || (!color && !fontScale)) {
    parent.append(text);
    return;
  }
  const span = document.createElement("span");
  if (color) span.style.color = `rgb(${color.join(", ")})`;
  if (fontScale) span.dataset.fontScale = String(fontScale);
  span.textContent = text;
  parent.append(span);
}

function emphasis(
  source: HTMLElement,
  target: HTMLElement,
  hasComputed: boolean,
  current: InheritedStyle,
  parent: InheritedStyle,
): void {
  if (!hasComputed || /^(H[1-6]|STRONG|B|EM|I|PRE|CODE)$/.test(source.tagName)) return;
  if (current.fontWeight >= 600 && parent.fontWeight < 600) {
    wrapEmphasis(target, "strong");
  }
  if (current.fontStyle === "italic" && parent.fontStyle !== "italic") {
    wrapEmphasis(target, "em");
  }
}

function copyNode(
  source: Node,
  parent: HTMLElement,
  options: ContentOptions,
  headingOffset: number,
  parentStyle: InheritedStyle,
): void {
  if (source.nodeType === Node.TEXT_NODE) {
    const text = source.textContent || "";
    if (options.preserveWhitespace) {
      appendStyledText(parent, text, parentStyle.color);
      return;
    }
    const lines =
      options.preserveRenderedLineBreaks && parentStyle.keepsNewlines
        ? text.split(/\r\n?|\n/)
        : [text];
    lines.forEach((line, index) => {
      if (index > 0) parent.append(document.createElement("br"));
      if (line) {
        appendStyledText(
          parent,
          line.replace(/[\t\r\n\f ]+/g, " "),
          parentStyle.color,
          parentStyle.fontScale,
        );
      }
    });
    return;
  }
  if (!(source instanceof HTMLElement)) return;
  if (source === options.exclude) return;
  if (
    SKIP_TAGS.has(source.tagName) ||
    source.hidden ||
    source.getAttribute("aria-hidden") === "true" ||
    options.shouldSkip?.(source)
  )
    return;
  const computed = source.isConnected ? getComputedStyle(source) : null;
  const display = computed ? computed.display : source.style.display;
  const visibility = computed ? computed.visibility : source.style.visibility;
  if (display === "none" || visibility === "hidden") return;
  const replacement = options.replaceElement?.(source);
  if (replacement) {
    copyNode(
      replacement,
      parent,
      { ...options, replaceElement: undefined },
      headingOffset,
      parentStyle,
    );
    return;
  }
  if (source instanceof HTMLImageElement) {
    appendImage(parent, source, options);
    return;
  }
  const quoteSource = options.quoteSource?.(source);
  const heading = source.tagName.match(/^H([1-6])$/);
  // Editors can style a layout container (div/section) as an inline wrapper around inline content.
  const inlineLayout =
    FLOW_TAGS.has(source.tagName) && /^(?:inline(?:[-\s]|$)|contents$)/.test(display);
  const tag = quoteSource
    ? "blockquote"
    : heading
      ? `h${Math.min(6, Number(heading[1]) + headingOffset)}`
      : inlineLayout
        ? "span"
        : INLINE_TAGS.has(source.tagName) ||
            BLOCK_TAGS.has(source.tagName) ||
            FLOW_TAGS.has(source.tagName)
          ? source.tagName.toLowerCase()
          : computed && ["block", "flex", "grid", "flow-root"].includes(computed.display)
            ? "div"
            : "span";
  const target = document.createElement(tag);
  if (tag === "figure" && source.dataset.layout === "thumbnail")
    target.dataset.layout = "thumbnail";
  if (tag === "pre" && options.usesNbspForCodeSpacing?.(source)) {
    target.dataset.codeIndent = "spaces";
  }
  if (tag === "pre" && computed && options.preserveAuthorTypography) {
    const code = source.querySelector(":scope > code");
    const codeStyle = code && getComputedStyle(code);
    const background =
      (codeStyle && solidColor(codeStyle.backgroundColor)) || solidColor(computed.backgroundColor);
    if (background) {
      target.style.backgroundColor = `rgb(${background.join(", ")})`;
      const foreground = solidColor(codeStyle?.color || computed.color);
      if (foreground) target.style.color = `rgb(${foreground.join(", ")})`;
    }
  }
  if (tag === "p" && options.preserveParagraphAlignment) {
    target.style.textAlign = paragraphAlignment(source.style.textAlign) ?? "";
  }
  if (options.preserveAuthorTypography && (FLOW_TAGS.has(source.tagName) || heading)) {
    target.style.textAlign =
      paragraphAlignment(computed?.textAlign ?? source.style.textAlign) ?? "";
  }
  if (quoteSource && /^https?:\/\//i.test(quoteSource)) {
    target.setAttribute("cite", quoteSource);
  }
  if (
    target instanceof HTMLAnchorElement &&
    source instanceof HTMLAnchorElement &&
    /^https?:$/.test(source.protocol)
  )
    target.href = source.href;
  if (source.tagName === "OL" && source.hasAttribute("start"))
    target.setAttribute("start", String((source as HTMLOListElement).start));
  if (["TD", "TH"].includes(source.tagName)) {
    for (const attribute of ["colspan", "rowspan"]) {
      const value = Number(source.getAttribute(attribute));
      if (value > 0 && value <= 100) target.setAttribute(attribute, String(value));
    }
  }
  const childOptions =
    source.tagName === "PRE" ? { ...options, preserveWhitespace: true } : options;
  const currentStyle = computed ? readInheritedStyle(computed) : parentStyle;
  if (computed && options.preserveAuthorTypography) {
    currentStyle.baseFontSize = parentStyle.baseFontSize;
    if (tag === "pre") {
      const code = source.querySelector(":scope > code");
      currentStyle.codeBaseColor = (code && getComputedStyle(code).color) || computed.color;
      currentStyle.color = undefined;
    } else if (parentStyle.codeBaseColor) {
      currentStyle.codeBaseColor = parentStyle.codeBaseColor;
      currentStyle.color =
        computed.color !== parentStyle.codeBaseColor ? solidColor(computed.color) : undefined;
    } else {
      currentStyle.color = source.style.color ? accentColor(computed.color) : parentStyle.color;
    }
    currentStyle.fontScale = parentStyle.fontScale;
    if (source.style.fontSize && currentStyle.baseFontSize) {
      const scale = Number.parseFloat(computed.fontSize) / currentStyle.baseFontSize;
      currentStyle.fontScale =
        scale >= 1.15 || scale <= 0.88
          ? Math.min(2.5, Math.max(0.8, Math.round(scale * 100) / 100))
          : undefined;
    }
  }
  for (const child of source.childNodes) {
    copyNode(child, target, childOptions, headingOffset, currentStyle);
  }
  emphasis(source, target, computed !== null, currentStyle, parentStyle);
  const horizontalInlineFlex =
    (display === "inline-flex" || display === "inline flex") &&
    !(computed ?? source.style).flexDirection.startsWith("column");
  if (
    inlineLayout &&
    display !== "contents" &&
    !target.querySelector(SEMANTIC_BLOCK_SELECTOR) &&
    (horizontalInlineFlex || !hasMultipleFlowChildren(target))
  ) {
    flattenToInline(target);
  }
  // Drop inert inline wrappers, including all original classes, spacing and fixed sizes.
  if (tag === "span") parent.append(...target.childNodes);
  else if (
    hasContent(target) ||
    tag === "br" ||
    tag === "hr" ||
    ((tag === "td" || tag === "th") && parent.tagName === "TR") ||
    (tag === "tr" &&
      (parent.tagName === "TABLE" || TABLE_SECTION_TAGS.has(parent.tagName)) &&
      target.querySelector(":scope > td, :scope > th") !== null) ||
    (parent.tagName === "TABLE" &&
      TABLE_SECTION_TAGS.has(target.tagName) &&
      target.querySelector(":scope > tr > :is(td, th)") !== null)
  ) {
    parent.append(target);
  }
}

function trimInlineEdge(element: HTMLElement, start: boolean): void {
  let edge = start ? element.firstChild : element.lastChild;
  while (edge) {
    if (edge.nodeType === Node.TEXT_NODE) {
      if (edge.textContent?.trim()) return;
    } else if (edge.nodeName !== "BR") {
      if (!(edge instanceof HTMLElement) || edge.tagName === "IMG") return;
      trimInlineEdge(edge, start);
      if (edge.hasChildNodes()) return;
    }
    edge.remove();
    edge = start ? element.firstChild : element.lastChild;
  }
}

function trimBreaks(element: HTMLElement): void {
  trimInlineEdge(element, true);
  trimInlineEdge(element, false);
}

function paragraphAlignment(value: string): "center" | "right" | undefined {
  return value === "center" || value === "right" ? value : undefined;
}

// Layout wrappers never own spacing. Only semantic blocks produced here do.
function normalizeFlow(container: HTMLElement): void {
  const output = document.createDocumentFragment();
  const createParagraph = () => {
    const paragraph = document.createElement("p");
    paragraph.style.textAlign = container.style.textAlign;
    return paragraph;
  };
  let paragraph = createParagraph();
  const flush = () => {
    trimBreaks(paragraph);
    if (hasContent(paragraph)) {
      if (!paragraph.textContent?.trim() && paragraph.querySelector("img")) {
        const figure = document.createElement("figure");
        figure.append(...paragraph.childNodes);
        output.append(figure);
      } else output.append(paragraph);
    }
    paragraph = createParagraph();
  };
  for (const child of Array.from(container.childNodes)) {
    if (child instanceof HTMLElement && FLOW_TAGS.has(child.tagName)) {
      flush();
      normalizeFlow(child);
      output.append(...child.childNodes);
    } else if (child instanceof HTMLElement && BLOCK_TAGS.has(child.tagName)) {
      flush();
      normalizeBlock(child);
      if (child.tagName === "HR" || hasContent(child)) output.append(child);
    } else if (child.nodeName === "BR" && paragraph.lastChild?.nodeName === "BR") {
      flush();
    } else if (
      child instanceof HTMLAnchorElement &&
      (child.querySelector(SEMANTIC_BLOCK_SELECTOR) ||
        (child.closest("blockquote[cite]") && child.querySelector("div")))
    ) {
      // Links can wrap flow content when they sit outside the generated paragraph.
      flush();
      normalizeFlow(child);
      if (hasContent(child)) output.append(child);
    } else if (
      child instanceof HTMLElement &&
      INLINE_TAGS.has(child.tagName) &&
      child.firstElementChild
    ) {
      flattenToInline(child);
      if (hasContent(child)) paragraph.append(child);
    } else paragraph.append(child);
  }
  flush();
  container.replaceChildren(output);
}

function hasMultipleFlowChildren(element: HTMLElement): boolean {
  let flowCount = 0;
  for (const child of Array.from(element.children)) {
    if (child instanceof HTMLElement && FLOW_TAGS.has(child.tagName)) {
      flowCount += 1;
      if (flowCount > 1 || hasMultipleFlowChildren(child)) return true;
    }
  }
  return false;
}

function endsWithSpaceOrBreak(node: Node | null): boolean {
  if (!node || node.nodeName === "BR") return true;
  const text = node.textContent || "";
  return text.length > 0 && /\s$/.test(text);
}

function startsWithSpaceOrBreak(node: Node | null): boolean {
  if (!node || node.nodeName === "BR") return true;
  const text = node.textContent || "";
  return text.length > 0 && /^\s/.test(text);
}

function flattenToInline(container: HTMLElement): void {
  const output = document.createDocumentFragment();
  let afterBlock = false;
  const maybeSeparate = (next: Node | null): void => {
    if (!endsWithSpaceOrBreak(output.lastChild) && !startsWithSpaceOrBreak(next)) {
      output.append(document.createTextNode(" "));
    }
  };
  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.textContent) {
        if (afterBlock) maybeSeparate(child);
        output.append(child);
        if (child.textContent.trim()) afterBlock = false;
      }
      continue;
    }
    if (!(child instanceof HTMLElement) || child.tagName === "HR") continue;
    if (INLINE_TAGS.has(child.tagName) || child.tagName === "IMG") {
      if (child.tagName !== "BR" && child.tagName !== "IMG") {
        flattenToInline(child);
        if (!hasContent(child)) continue;
      }
      if (afterBlock) maybeSeparate(child);
      output.append(child);
      afterBlock = false;
      continue;
    }
    // HTML5 forbids block/flow elements inside headings; unwrap while keeping words separated.
    flattenToInline(child);
    if (!hasContent(child)) continue;
    maybeSeparate(child.firstChild);
    output.append(...child.childNodes);
    afterBlock = true;
  }
  container.replaceChildren(output);
}

function normalizeBlock(block: HTMLElement): void {
  if (block.tagName === "PRE") return;
  if (HEADING_TAGS.has(block.tagName)) {
    flattenToInline(block);
    trimBreaks(block);
    return;
  }
  if (["LI", "BLOCKQUOTE", "FIGCAPTION", "TD", "TH"].includes(block.tagName)) {
    normalizeFlow(block);
    return;
  }
  for (const child of Array.from(block.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (FLOW_TAGS.has(child.tagName)) {
      normalizeFlow(child);
      child.replaceWith(...child.childNodes);
    } else normalizeBlock(child);
  }
}

function normalizeToContainer(source: Node, options: ContentOptions = {}): HTMLDivElement {
  const headings = source instanceof HTMLElement ? [source, ...source.querySelectorAll("h1")] : [];
  const headingOffset = headings.some(
    (element) => element !== options.exclude && element.tagName === "H1",
  )
    ? 1
    : 0;
  const parentElement = source instanceof HTMLElement ? source.parentElement : null;
  const initialStyle =
    parentElement && parentElement.isConnected
      ? readInheritedStyle(getComputedStyle(parentElement))
      : DEFAULT_STYLE;
  const baseFontSize =
    options.preserveAuthorTypography && source instanceof HTMLElement && source.isConnected
      ? Number.parseFloat(getComputedStyle(source).fontSize)
      : undefined;
  const content = document.createElement("div");
  copyNode(source, content, options, headingOffset, { ...initialStyle, baseFontSize });
  normalizeFlow(content);
  return content;
}

function domChildrenToInlines(parent: Node, assets: AssetCollector): InlineNode[] {
  const result: InlineNode[] = [];
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent || "";
      if (text) result.push({ type: "text", text });
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "BR") {
      result.push({ type: "break" });
      continue;
    }
    if (child.tagName === "SPAN") {
      const text = child.textContent ?? "";
      const color = accentColor(child.style.color);
      const fontScale = Number(child.dataset.fontScale) || undefined;
      if (text) result.push({ type: "text", text, color, fontScale });
      continue;
    }
    if (child instanceof HTMLImageElement) {
      const url = child.getAttribute("src") || "";
      if (!url) continue;
      const alt = child.alt || "";
      const ref = assets.register(url, alt);
      result.push({ type: "image", assetId: ref.id, url: ref.url, alt });
      continue;
    }
    if (child.tagName === "A") {
      const href = child.getAttribute("href") || undefined;
      const children = domChildrenToInlines(child, assets);
      if (children.length > 0) result.push({ type: "link", href, children });
      continue;
    }
    if (INLINE_MARK_TAGS.has(child.tagName)) {
      const children = domChildrenToInlines(child, assets);
      if (children.length > 0) {
        result.push({
          type: "mark",
          mark: child.tagName.toLowerCase() as InlineMark,
          children,
        });
      }
      continue;
    }
    result.push(...domChildrenToInlines(child, assets));
  }
  return result;
}

function domRowsToTableRows(parent: Element, assets: AssetCollector): TableRow[] {
  const rows: TableRow[] = [];
  for (const child of Array.from(parent.children)) {
    if (!(child instanceof HTMLElement) || child.tagName !== "TR") continue;
    const cells: TableCell[] = [];
    for (const cellEl of Array.from(child.children)) {
      if (!(cellEl instanceof HTMLElement) || !["TD", "TH"].includes(cellEl.tagName)) continue;
      const colspan = Number(cellEl.getAttribute("colspan")) || undefined;
      const rowspan = Number(cellEl.getAttribute("rowspan")) || undefined;
      cells.push({
        header: cellEl.tagName === "TH",
        colspan,
        rowspan,
        blocks: domContainerToBlocks(cellEl, assets),
      });
    }
    if (cells.length > 0) rows.push({ cells });
  }
  return rows;
}

function domTableToBlock(table: HTMLElement, assets: AssetCollector): Block | null {
  const sections: TableSection[] = [];
  const looseRows: TableRow[] = [];
  const flushLoose = () => {
    if (looseRows.length > 0) {
      sections.push({ kind: "tbody", rows: looseRows.splice(0) });
    }
  };
  for (const child of Array.from(table.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "THEAD" || child.tagName === "TBODY" || child.tagName === "TFOOT") {
      flushLoose();
      const rows = domRowsToTableRows(child, assets);
      if (rows.length > 0) {
        sections.push({ kind: child.tagName.toLowerCase() as TableSection["kind"], rows });
      }
    } else if (child.tagName === "TR") {
      const parsed = domRowsToTableRows(table, assets);
      if (parsed.length > 0) {
        sections.push({ kind: "tbody", rows: parsed });
      }
      break;
    }
  }
  flushLoose();
  return sections.length > 0 ? { type: "table", sections } : null;
}

function domFigureToBlock(figure: HTMLElement, assets: AssetCollector): FigureBlock | null {
  const content: FigureBlock["content"] = [];
  const caption: Block[] = [];
  const wrapper = document.createDocumentFragment();
  for (const child of Array.from(figure.childNodes)) {
    wrapper.append(child);
    if (child instanceof HTMLElement && child.tagName === "FIGCAPTION") {
      caption.push(...domContainerToBlocks(child, assets));
    } else if (
      child instanceof HTMLElement &&
      (BLOCK_TAGS.has(child.tagName) ||
        FLOW_TAGS.has(child.tagName) ||
        (child.tagName === "A" && child.querySelector(SEMANTIC_BLOCK_SELECTOR)))
    ) {
      for (const block of domContainerToBlocks(wrapper, assets)) {
        if (block.type === "figure" && !block.caption) {
          content.push(...block.content);
        } else {
          content.push({ type: "block", block });
        }
      }
    } else {
      content.push(...domChildrenToInlines(wrapper, assets));
    }
    wrapper.replaceChildren();
  }
  if (content.length === 0 && caption.length === 0) return null;
  const block: FigureBlock = { type: "figure", content };
  if (caption.length > 0) block.caption = caption;
  if (figure.dataset.layout === "thumbnail") block.layout = "thumbnail";
  return block;
}

function domListToBlock(list: HTMLElement, assets: AssetCollector): Block | null {
  const ordered = list.tagName === "OL";
  const startAttr = ordered ? list.getAttribute("start") : null;
  const start = startAttr !== null ? Number(startAttr) : undefined;
  const items: ListItem[] = [];
  for (const child of Array.from(list.children)) {
    if (!(child instanceof HTMLElement) || child.tagName !== "LI") continue;
    const blocks = domContainerToBlocks(child, assets);
    if (blocks.length > 0) items.push({ blocks });
  }
  if (items.length === 0) return null;
  return start !== undefined && Number.isFinite(start)
    ? { type: "list", ordered, start, items }
    : { type: "list", ordered, items };
}

function domCodeToBlock(pre: HTMLElement): CodeBlock | null {
  const runs: NonNullable<CodeBlock["runs"]> = [];
  const normalizeNbsp = pre.dataset.codeIndent === "spaces";
  const visit = (node: Node, color?: TextColor): void => {
    if (node.nodeType === Node.TEXT_NODE || node.nodeName === "BR") {
      const text = node.nodeName === "BR" ? "\n" : node.textContent || "";
      if (text) {
        runs.push({
          text: normalizeNbsp ? text.replaceAll("\u00a0", " ") : text,
          color,
        });
      }
    } else if (node instanceof HTMLElement) {
      const inherited = solidColor(node.style.color) ?? color;
      node.childNodes.forEach((child) => visit(child, inherited));
    }
  };
  pre.childNodes.forEach((node) => visit(node));
  const text = runs.map((run) => run.text).join("");
  if (!text) return null;
  const background = solidColor(pre.style.backgroundColor);
  const foreground = solidColor(pre.style.color);
  return {
    type: "code",
    text,
    ...(runs.some((run) => run.color) && { runs }),
    ...(background && { background, foreground }),
  };
}

function domContainerToBlocks(container: ParentNode, assets: AssetCollector): Block[] {
  const blocks: Block[] = [];
  for (const child of Array.from(container.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "P") {
      const children = domChildrenToInlines(child, assets);
      const align = paragraphAlignment(child.style.textAlign);
      if (children.length > 0)
        blocks.push({ type: "paragraph", children, ...(align && { align }) });
      continue;
    }
    const headingMatch = child.tagName.match(/^H([1-6])$/);
    if (headingMatch) {
      const children = domChildrenToInlines(child, assets);
      const align = paragraphAlignment(child.style.textAlign);
      if (children.length > 0) {
        blocks.push({
          type: "heading",
          level: Number(headingMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6,
          children,
          ...(align && { align }),
        });
      }
      continue;
    }
    if (child.tagName === "UL" || child.tagName === "OL") {
      const list = domListToBlock(child, assets);
      if (list) blocks.push(list);
      continue;
    }
    if (child.tagName === "BLOCKQUOTE") {
      const inner = domContainerToBlocks(child, assets);
      const sourceUrl = child.getAttribute("cite") || undefined;
      if (inner.length > 0)
        blocks.push({ type: "blockquote", blocks: inner, ...(sourceUrl && { sourceUrl }) });
      continue;
    }
    if (child.tagName === "PRE") {
      const code = domCodeToBlock(child);
      if (code) blocks.push(code);
      continue;
    }
    if (child.tagName === "FIGURE") {
      const figure = domFigureToBlock(child, assets);
      if (figure) blocks.push(figure);
      continue;
    }
    if (child.tagName === "HR") {
      blocks.push({ type: "divider" });
      continue;
    }
    if (child.tagName === "TABLE") {
      const table = domTableToBlock(child, assets);
      if (table) blocks.push(table);
      continue;
    }
    if (child.tagName === "A") {
      const href = child.getAttribute("href") || undefined;
      const inner = domContainerToBlocks(child, assets);
      if (inner.length > 0) blocks.push({ type: "link-block", href, blocks: inner });
      continue;
    }
    blocks.push(...domContainerToBlocks(child, assets));
  }
  return blocks;
}

export function normalizeToBlocks(
  source: Node,
  options: ContentOptions = {},
  assets: AssetCollector = createAssetCollector(),
): { blocks: Block[]; assets: AssetRef[] } {
  const container = normalizeToContainer(source, options);
  const blocks = domContainerToBlocks(container, assets);
  return { blocks, assets: assets.list() };
}

export function appendReadingContent(
  source: Node,
  parent: HTMLElement,
  options: ContentOptions = {},
): void {
  const content = normalizeToContainer(source, options);
  parent.append(...content.childNodes);
}
