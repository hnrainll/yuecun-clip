import { canProxyImage } from "../core/assets";
import { canonicalUrl, hasDomContent, readStructuredMetadata } from "../core/metadata";
import { imageUrl, type ContentOptions } from "../core/normalize";
import {
  BILIBILI_GOODS_LINK_EVENT,
  BILIBILI_GOODS_LINK_RESPONSE_ATTR,
  BILIBILI_GOODS_SNAPSHOT_ATTR,
} from "./bilibili-goods-link";
import { BILIBILI_META, matchesSiteHost } from "./meta";
import type { SiteAdapter } from "./types";

function parseSafeHttpUrl(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function cleanBilibiliTitle(value: string): string {
  return value.replace(/\s*(?:[-–—|]\s*哔哩哔哩|_哔哩哔哩_bilibili)\s*$/, "").trim();
}

function videoCard(source: HTMLElement): HTMLElement {
  const doc = source.ownerDocument;
  const figure = doc.createElement("figure");
  const id = source
    .querySelector(".video-player-container")
    ?.id.match(/^video-player-(BV[\da-z]{10}|av\d+)$/i)?.[1];
  const title = source.querySelector(".video-card-player-title")?.textContent?.trim();
  const cover = source
    .querySelector<HTMLElement>(".video-player-cover")
    ?.style.backgroundImage.match(/^url\("((?:https?:)?\/\/[^"]+)"\)$/)?.[1]
    ?.replace(/^(?:https?:)?\/\//, "https://");
  if (cover && canProxyImage("www.bilibili.com", cover)) {
    const image = doc.createElement("img");
    image.src = cover;
    image.alt = title ? "" : "视频封面";
    figure.append(image);
  }
  if (title || id) {
    const caption = doc.createElement("figcaption");
    caption.textContent = title || "观看视频";
    figure.append(caption);
  }
  if (!id) return figure;
  const link = doc.createElement("a");
  link.href = `https://www.bilibili.com/video/${id}/`;
  link.append(figure);
  return link;
}

function goodsCard(source: HTMLElement): HTMLElement | undefined {
  const item = source.querySelector(".bili-dyn-card-goods__one");
  const title = item?.querySelector(".bili-dyn-card-goods__one__detail__name")?.textContent?.trim();
  if (!item || !title) return;

  const doc = source.ownerDocument;
  const figure = doc.createElement("figure");
  figure.dataset.layout = "thumbnail";
  const cover = item.querySelector<HTMLImageElement>(".bili-dyn-card-goods__one__cover img");
  const coverUrl = cover && imageUrl(cover, bilibiliNormalizeOptions);
  if (coverUrl) {
    const image = doc.createElement("img");
    image.src = coverUrl;
    image.alt = "";
    figure.append(image);
  }
  const caption = doc.createElement("figcaption");
  const label = source.querySelector(".bili-dyn-card-goods__mark")?.textContent?.trim();
  if (label) {
    const byline = doc.createElement("p");
    byline.textContent = label;
    caption.append(byline);
  }
  const name = doc.createElement("p");
  const emphasis = doc.createElement("strong");
  emphasis.textContent = title;
  name.append(emphasis);
  caption.append(name);
  const price = item.querySelector(".bili-dyn-card-goods__one__detail__price")?.textContent?.trim();
  if (price) {
    const amount = doc.createElement("p");
    amount.textContent = price;
    caption.append(amount);
  }
  source.dispatchEvent(new Event(BILIBILI_GOODS_LINK_EVENT, { bubbles: true }));
  const href =
    item.getAttribute(BILIBILI_GOODS_LINK_RESPONSE_ATTR) ??
    item.getAttribute(BILIBILI_GOODS_SNAPSHOT_ATTR);
  item.removeAttribute(BILIBILI_GOODS_LINK_RESPONSE_ATTR);
  const url = parseSafeHttpUrl(href);
  if (url) {
    const action = doc.createElement("p");
    const link = doc.createElement("a");
    link.href = url.href;
    link.textContent =
      item.querySelector(".bili-dyn-card-goods__one__action")?.textContent?.trim() || "查看商品";
    action.append(link);
    caption.append(action);
  }
  figure.append(caption);
  return figure;
}

function paragraphUrl(source: HTMLElement): HTMLAnchorElement | undefined {
  if (source.tagName !== "SPAN" || !source.closest("p") || source.closest("a")) return;
  if (source.childNodes.length !== 1 || source.firstChild?.nodeType !== Node.TEXT_NODE) return;
  const text = source.textContent ?? "";
  if (!/^https?:\/\/\S+$/i.test(text)) return;
  const url = parseSafeHttpUrl(text);
  if (!url) return;
  const link = source.ownerDocument.createElement("a");
  link.href = url.href;
  link.textContent = text;
  return link;
}

export const bilibiliNormalizeOptions: ContentOptions = {
  preferLazyImages: true,
  preserveParagraphAlignment: true,
  preserveRenderedLineBreaks: true,
  replaceElement(source) {
    if (source.matches(".opus-para-link-card .video-card--player")) return videoCard(source);
    if (source.matches(".opus-para-link-card .bili-dyn-card-goods")) return goodsCard(source);
    if (!source.matches(".opus-para-pic .opus-pic-view")) return paragraphUrl(source);
    const caption = source.querySelector(".opus-pic-view__caption")?.textContent?.trim();
    const image = source.querySelector("img");
    if (!image || !caption) return;
    const url = imageUrl(image, bilibiliNormalizeOptions);
    if (!url) return;
    const doc = source.ownerDocument;
    const figure = doc.createElement("figure");
    const figcaption = doc.createElement("figcaption");
    const paragraph = doc.createElement("p");
    paragraph.style.textAlign = "center";
    paragraph.textContent = caption;
    figcaption.append(paragraph);
    const picture = doc.createElement("img");
    picture.src = url;
    picture.alt = image.alt;
    figure.append(picture, figcaption);
    return figure;
  },
  shouldSkip: (element) => element.matches(".opus-para-pic .bili-dyn-pic__tag"),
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
