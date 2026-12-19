import {
  blocksHaveReadableContent,
  type Block,
  type FigureBlock,
  type PageUrl,
  type ReadingDocument,
} from "./ir";
import { buildPublishedAt, dedupeMetaParts } from "./metadata";
import { createAssetCollector, normalizeImageToFigure, normalizeToBlocks } from "./normalize";
import type { SiteAdapter } from "../sites/types";

export function matchAdapter(
  adapters: readonly SiteAdapter[],
  url: Pick<PageUrl, "hostname" | "pathname">,
): SiteAdapter | undefined {
  return (
    adapters.find((adapter) => adapter.tier === "site" && adapter.match(url)) ??
    adapters.find((adapter) => adapter.tier === "fallback" && adapter.match(url))
  );
}

export function runExtractionPipeline(
  adapters: readonly SiteAdapter[],
  doc: Document,
  url: PageUrl,
): ReadingDocument | null {
  const adapter = matchAdapter(adapters, url);
  if (!adapter) return null;
  const raw = adapter.extract(doc, url);
  if (!raw) return null;

  const assets = createAssetCollector();
  const options = raw.normalizeOptions;

  const cover: Block[] = [];
  if (raw.cover) {
    if (raw.cover instanceof HTMLImageElement) {
      const figure = normalizeImageToFigure(raw.cover, options, assets);
      if (figure) cover.push(figure);
    } else {
      cover.push(...normalizeToBlocks(raw.cover, options, assets).blocks);
    }
  }

  const blocks = raw.body ? normalizeToBlocks(raw.body, options, assets).blocks : [];

  const media: FigureBlock[] = [];
  if (raw.media) {
    for (const image of raw.media) {
      const figure = normalizeImageToFigure(image, options, assets);
      if (figure && blocksHaveReadableContent([figure])) {
        media.push(figure);
      }
    }
  }

  if (!blocksHaveReadableContent(blocks) && media.length === 0) {
    return null;
  }

  const publishedAt = buildPublishedAt(raw.publishedAt);
  const metaSource =
    raw.metaParts ??
    (raw.kind === "post" ? [publishedAt?.display] : [raw.author, publishedAt?.display]);

  return {
    siteId: adapter.meta.id,
    kind: raw.kind,
    title: raw.title,
    heading: raw.heading,
    author: raw.author,
    publishedAt,
    meta: dedupeMetaParts(metaSource),
    sourceUrl: raw.sourceUrl,
    preserveWhitespace: raw.preserveWhitespace,
    cover,
    blocks,
    media,
    assets: assets.list(),
  };
}
