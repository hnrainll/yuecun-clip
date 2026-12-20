// Pure, DOM-free canonical document representation shared by all sites and exporters.
export type DocumentKind = "article" | "post";

export interface PageUrl {
  hostname: string;
  pathname: string;
  origin: string;
  href: string;
}

export interface AssetRef {
  id: string;
  url: string;
  alt: string;
}

export interface PublishedAt {
  raw: string;
  display: string;
}

export type InlineMark = "strong" | "b" | "em" | "i" | "code" | "sup" | "sub" | "s" | "del" | "u";

export type TextColor = readonly [number, number, number];
type TextAlignment = "center" | "right";

export type InlineNode =
  | { type: "text"; text: string; color?: TextColor; fontScale?: number }
  | { type: "break" }
  | { type: "image"; assetId: string; url: string; alt: string }
  | { type: "link"; href?: string; children: InlineNode[] }
  | { type: "mark"; mark: InlineMark; children: InlineNode[] };

export interface ParagraphBlock {
  type: "paragraph";
  children: InlineNode[];
  align?: TextAlignment;
}

export interface HeadingBlock {
  type: "heading";
  level: 1 | 2 | 3 | 4 | 5 | 6;
  children: InlineNode[];
  align?: TextAlignment;
}

export interface ListItem {
  blocks: Block[];
}

export interface ListBlock {
  type: "list";
  ordered: boolean;
  start?: number;
  items: ListItem[];
}

export interface BlockquoteBlock {
  type: "blockquote";
  blocks: Block[];
  sourceUrl?: string;
}

export interface CodeBlock {
  type: "code";
  text: string;
  runs?: { text: string; color?: TextColor }[];
  background?: TextColor;
  foreground?: TextColor;
}

export interface FigureBlock {
  type: "figure";
  layout?: "thumbnail";
  content: (InlineNode | { type: "block"; block: Block })[];
  caption?: Block[];
}

export interface DividerBlock {
  type: "divider";
}

export interface TableCell {
  header: boolean;
  colspan?: number;
  rowspan?: number;
  blocks: Block[];
}

export interface TableRow {
  cells: TableCell[];
}

export interface TableSection {
  kind: "thead" | "tbody" | "tfoot";
  rows: TableRow[];
}

export interface TableBlock {
  type: "table";
  sections: TableSection[];
}

export interface LinkBlock {
  type: "link-block";
  href?: string;
  blocks: Block[];
}

export type Block =
  | ParagraphBlock
  | HeadingBlock
  | ListBlock
  | BlockquoteBlock
  | CodeBlock
  | FigureBlock
  | DividerBlock
  | TableBlock
  | LinkBlock;

export interface ReadingDocument {
  siteId: string;
  kind: DocumentKind;
  title: string;
  heading?: string;
  author?: string;
  publishedAt?: PublishedAt;
  meta: string[];
  sourceUrl: string;
  preserveWhitespace?: boolean;
  cover: Block[];
  blocks: Block[];
  media: FigureBlock[];
  assets: AssetRef[];
}

function inlineHasReadableContent(nodes: readonly InlineNode[]): boolean {
  for (const node of nodes) {
    if (node.type === "image") return true;
    if (node.type === "text" && node.text.trim()) return true;
    if ((node.type === "link" || node.type === "mark") && inlineHasReadableContent(node.children)) {
      return true;
    }
  }
  return false;
}

export function blocksHaveReadableContent(blocks: readonly Block[]): boolean {
  for (const block of blocks) {
    switch (block.type) {
      case "paragraph":
      case "heading":
        if (inlineHasReadableContent(block.children)) return true;
        break;
      case "figure":
        if (
          block.content.some((item) =>
            item.type === "block"
              ? blocksHaveReadableContent([item.block])
              : inlineHasReadableContent([item]),
          ) ||
          (block.caption && blocksHaveReadableContent(block.caption))
        ) {
          return true;
        }
        break;
      case "code":
        if (block.text.trim()) return true;
        break;
      case "list":
        if (block.items.some((item) => blocksHaveReadableContent(item.blocks))) return true;
        break;
      case "blockquote":
      case "link-block":
        if (blocksHaveReadableContent(block.blocks)) return true;
        break;
      case "table":
        if (
          block.sections.some((section) =>
            section.rows.some((row) =>
              row.cells.some((cell) => blocksHaveReadableContent(cell.blocks)),
            ),
          )
        ) {
          return true;
        }
        break;
      case "divider":
        break;
    }
  }
  return false;
}
