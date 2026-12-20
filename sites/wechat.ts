import { hasDomContent, readStructuredMetadata } from "../core/metadata";
import type { ContentOptions } from "../core/normalize";
import { matchesSiteHost, WECHAT_META } from "./meta";
import type { SiteAdapter } from "./types";

export const wechatNormalizeOptions: ContentOptions = {
  preferLazyImages: true,
  preserveAuthorTypography: true,
  preserveRenderedLineBreaks: true,
  usesNbspForCodeSpacing: (pre) => pre.dataset.tool === "mdnice编辑器",
  shouldSkip(element) {
    return element.matches(
      "#js_image_content > .rich_media_title, #js_image_content > .rich_media_meta_list",
    );
  },
  classifyImage(image, url) {
    if (
      /\/(we-emoji|icon\/emotion|qqface|emoji)\//i.test(url) ||
      image.classList.contains("qqface_img") ||
      image.classList.contains("icon_emotion") ||
      image.hasAttribute("data-emoji")
    ) {
      return /^(?:image|图片)$/i.test(image.alt.trim()) ? "skip" : "emoji";
    }
    return "content";
  },
};

export const wechatAdapter: SiteAdapter = {
  meta: WECHAT_META,
  tier: "site",
  match(url) {
    return matchesSiteHost(WECHAT_META, url.hostname) && /^\/s(?:\/[^/]+|\/?$)/.test(url.pathname);
  },
  pageDetails(doc, _url, root) {
    const structured = readStructuredMetadata(doc);
    return {
      title:
        structured.title ||
        doc.querySelector("#activity-name")?.textContent?.trim() ||
        root?.querySelector("h1")?.textContent?.trim() ||
        doc.title.trim() ||
        "微信文章",
      author:
        structured.author || doc.querySelector("#js_name")?.textContent?.trim() || "微信公众号",
    };
  },
  extract(doc, url) {
    const body = doc.querySelector<HTMLElement>("#js_content");
    const structured = readStructuredMetadata(doc);
    const title = structured.title || doc.querySelector("#activity-name")?.textContent?.trim();
    if (!title || !body || !hasDomContent(body)) return null;
    const author =
      structured.author || doc.querySelector("#js_name")?.textContent?.trim() || "微信公众号";
    const publishedAt =
      doc.querySelector("#publish_time")?.textContent?.trim() || structured.publishedAt;
    const metaParts = [
      doc.querySelector("#js_author_name")?.textContent?.trim(),
      doc.querySelector("#js_name")?.textContent?.trim(),
      publishedAt,
    ];
    return {
      kind: "article",
      title,
      author,
      publishedAt,
      metaParts,
      body,
      // Legacy WeChat /s?__biz=…&mid=… links require their query parameters.
      sourceUrl: url.href,
      normalizeOptions: wechatNormalizeOptions,
    };
  },
};
