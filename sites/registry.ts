import type { PageUrl, ReadingDocument } from "../core/ir";
import { matchAdapter, runExtractionPipeline } from "../core/pipeline";
import { bilibiliAdapter } from "./bilibili";
import { findSiteMetaByHost } from "./meta";
import type { PageMetadata, SiteAdapter } from "./types";
import { wechatAdapter } from "./wechat";
import { xAdapter } from "./x";

// Registered adapters: curated site adapters take priority over any future fallback adapter.
export const SITE_ADAPTERS: readonly SiteAdapter[] = [wechatAdapter, bilibiliAdapter, xAdapter];

export function findSiteAdapter(
  url: Pick<PageUrl, "hostname" | "pathname"> = location,
): SiteAdapter | undefined {
  return matchAdapter(SITE_ADAPTERS, url);
}

export function isSupportedPage(url: Pick<PageUrl, "hostname" | "pathname"> = location): boolean {
  return !!findSiteAdapter(url);
}

export function extractReadingDocument(
  doc: Document = document,
  url: PageUrl = location,
): ReadingDocument | null {
  return runExtractionPipeline(SITE_ADAPTERS, doc, url);
}

export function pageDetails(
  root?: HTMLElement,
  doc: Document = document,
  url: Pick<PageUrl, "hostname" | "pathname"> = location,
): PageMetadata {
  const adapter =
    findSiteAdapter(url) ??
    SITE_ADAPTERS.find((item) => item.meta === findSiteMetaByHost(url.hostname)) ??
    xAdapter;
  return adapter.pageDetails
    ? adapter.pageDetails(doc, url, root)
    : { title: doc.title.trim() || "文章", author: adapter.meta.id };
}
