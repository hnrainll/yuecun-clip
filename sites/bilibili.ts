import { canonicalUrl, hasDomContent, readStructuredMetadata } from "../core/metadata";
import type { ContentOptions } from "../core/normalize";
import { BILIBILI_META, matchesSiteHost } from "./meta";
import type { SiteAdapter } from "./types";

function cleanBilibiliTitle(value: string): string {
  return value.replace(/\s*(?:[-–—|]\s*哔哩哔哩|_哔哩哔哩_bilibili)\s*$/, "").trim();
}

export const bilibiliNormalizeOptions: ContentOptions = {
  preferLazyImages: true,
  classifyImage(image, url) {
    if (url.includes("/bfs/emote/") || image.classList.contains("bili-rich-text-emoji")) {
      return "emoji";
    }
    return "content";
  },
};

export const bilibiliAdapter: SiteAdapter = {
  meta: BILIBILI_META,
  tier: "site",
  match(url) {
    return matchesSiteHost(BILIBILI_META, url.hostname) && /^\/opus\/\d+\/?$/.test(url.pathname);
  },
  pageDetails(doc, _url, root) {
    const structured = readStructuredMetadata(doc);
    return {
      title:
        cleanBilibiliTitle(structured.title || "") ||
        doc.querySelector(".opus-module-title__text")?.textContent?.trim() ||
        root?.querySelector("h1")?.textContent?.trim() ||
        cleanBilibiliTitle(doc.title) ||
        "B 站文章",
      author:
        structured.author ||
        doc.querySelector(".opus-module-author__name")?.textContent?.trim() ||
        "B 站",
    };
  },
  extract(doc, url) {
    const source = doc.querySelector<HTMLElement>(".bili-opus-view");
    const body = source?.querySelector<HTMLElement>(".opus-module-content");
    const structured = readStructuredMetadata(doc);
    const title =
      cleanBilibiliTitle(structured.title || "") ||
      source?.querySelector(".opus-module-title__text")?.textContent?.trim();
    if (!title || !body || !hasDomContent(body)) return null;
    const domAuthor = source?.querySelector(".opus-module-author__name")?.textContent?.trim();
    const author = structured.author || domAuthor || "B 站";
    const publishedAt =
      source?.querySelector(".opus-module-author__pub__text")?.textContent?.trim() ||
      structured.publishedAt;
    return {
      kind: "article",
      title,
      author,
      publishedAt,
      metaParts: [domAuthor, publishedAt],
      body,
      sourceUrl: canonicalUrl(url),
      normalizeOptions: bilibiliNormalizeOptions,
    };
  },
};
