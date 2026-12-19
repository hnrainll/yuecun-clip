import type { DocumentKind, PageUrl } from "../core/ir";
import type { ContentOptions } from "../core/normalize";

// Pure static metadata with zero DOM dependencies so manifest, background, and content scripts
// share one single source of truth without pulling extraction code into background.js.
export interface SiteMeta {
  readonly id: string;
  readonly pageHosts: readonly string[];
  readonly matches: readonly string[];
  readonly hostPermissions: readonly string[];
  readonly allowedCdnHosts: readonly string[];
  readonly fabBottomPx: number;
}

export type AdapterTier = "site" | "fallback";

export interface RawExtraction {
  kind: DocumentKind;
  title: string;
  heading?: string;
  author?: string;
  publishedAt?: string;
  metaParts?: (string | undefined)[];
  cover?: HTMLElement | HTMLImageElement | null;
  body: HTMLElement | null;
  media?: HTMLImageElement[];
  sourceUrl: string;
  preserveWhitespace?: boolean;
  normalizeOptions?: ContentOptions;
}

export interface PageMetadata {
  title: string;
  author: string;
}

export interface SiteAdapter {
  readonly meta: SiteMeta;
  readonly tier: AdapterTier;
  match(url: Pick<PageUrl, "hostname" | "pathname">): boolean;
  extract(doc: Document, url: PageUrl): RawExtraction | null;
  pageDetails?(
    doc: Document,
    url: Pick<PageUrl, "hostname" | "pathname">,
    root?: HTMLElement,
  ): PageMetadata;
}
