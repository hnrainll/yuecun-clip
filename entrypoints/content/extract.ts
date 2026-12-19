import {
  appendReadingContent,
  appendImage as copyImage,
  imageUrl as resolveImageUrl,
  type ContentOptions,
  type ImageKind,
} from "./normalize";

// Site-specific DOM contracts live here; rendering and normalization stay site-agnostic.
export type DocumentKind = "wechat" | "bilibili" | "tweet" | "article";

export interface PageUrl {
  hostname: string;
  pathname: string;
  origin: string;
  href: string;
}

export interface ExtractedDocument {
  kind: DocumentKind;
  title: string;
  author?: string;
  publishedAt?: string;
  metaParts?: (string | undefined)[];
  heading?: string;
  cover?: HTMLElement | HTMLImageElement | null;
  body: HTMLElement | null;
  bodyClassName?: string;
  media?: HTMLImageElement[];
  sourceUrl: string;
  normalizeOptions?: ContentOptions;
}

export interface SiteAdapter {
  name: string;
  match(url: Pick<PageUrl, "hostname" | "pathname">): boolean;
  extract(doc: Document, url: PageUrl): ExtractedDocument | null;
}

interface StructuredMetadata {
  title?: string;
  author?: string;
  publishedAt?: string;
}

const STATUS_PATH = /\/status(?:es)?\/(\d+)/;
const X_HOST = /(?:^|\.)(?:x|twitter)\.com$/;
const SELECTORS = {
  articleView: '[data-testid="twitterArticleReadView"]',
  articleBody:
    '[data-testid="twitterArticleRichTextView"], [data-article-body-html], [data-article-part="body"]',
  articleTitle: 'h1, [data-article-part="title"], [data-testid="twitter-article-title"]',
  articleCover: '[data-article-part="cover"], a[href*="/article/"][href*="/media/"]',
  tweetBody: '[data-testid="tweetText"], [class~="whitespace-pre-wrap"]',
  tweetMedia: '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]',
  author: '[data-testid="User-Name"]',
};

const X_SKIP_TEST_IDS = new Set([
  "caret",
  "reply",
  "retweet",
  "like",
  "bookmark",
  "share",
  "tweetButton",
]);

const PROSE_EXCLUDE_SELECTOR =
  'aside, nav, footer, header, [role="complementary"], [role="navigation"], [role="button"], [role="dialog"], [data-testid="reply"], [data-testid="User-Name"]';
const PROSE_EXCLUDE_TOKEN =
  /(?:^|[-_\s])(comments?|replies|reply|recommend\w*|related|sidebar|promo)(?:$|[-_\s])/i;

function classifyXImage(_image: HTMLImageElement, url: string): ImageKind {
  if (url.includes("/profile_images/")) return "skip";
  if (url.includes("/emoji/")) return "emoji";
  return "content";
}

const xNormalizeOptions: ContentOptions = {
  shouldSkip(element) {
    return (
      element.hasAttribute("data-post-avatar") ||
      element.hasAttribute("data-engagement-action") ||
      X_SKIP_TEST_IDS.has(element.dataset.testid || "")
    );
  },
  classifyImage: classifyXImage,
};

const bilibiliNormalizeOptions: ContentOptions = {
  preferLazyImages: true,
  classifyImage(image, url) {
    if (url.includes("/bfs/emote/") || image.classList.contains("bili-rich-text-emoji")) {
      return "emoji";
    }
    return "content";
  },
};

const wechatNormalizeOptions: ContentOptions = {
  preferLazyImages: true,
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

export function isWechatPage(url: Pick<Location, "hostname"> = location): boolean {
  return url.hostname === "mp.weixin.qq.com";
}

export function isBilibiliPage(url: Pick<Location, "hostname"> = location): boolean {
  return url.hostname === "www.bilibili.com";
}

function isXPage(url: Pick<Location, "hostname">): boolean {
  return X_HOST.test(url.hostname);
}

function statusId(url: Pick<PageUrl, "pathname">): string | null {
  return url.pathname.match(STATUS_PATH)?.[1] ?? null;
}

function hasBodyContent(body: HTMLElement): boolean {
  return !!body.textContent?.trim() || !!body.querySelector("img");
}

function canonicalUrl(url: Pick<PageUrl, "origin" | "pathname">): string {
  return new URL(url.pathname, url.origin).href;
}

function readMeta(doc: Document, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const content = doc
      .querySelector<HTMLMetaElement>(`meta[property="${key}"], meta[name="${key}"]`)
      ?.content?.trim();
    if (content) return content;
  }
  return undefined;
}

function extractJsonLdAuthor(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractJsonLdAuthor(item);
      if (found) return found;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["name", "alternateName"]) {
      const candidate = record[key];
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
  }
  return undefined;
}

function readJsonLd(doc: Document): StructuredMetadata {
  const result: StructuredMetadata = {};
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = node as Record<string, unknown>;
    const types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
    const article = types.some(
      (type) =>
        typeof type === "string" &&
        /^(?:https?:\/\/schema\.org\/)?(?:Article|NewsArticle|TechArticle|ScholarlyArticle|BlogPosting|SocialMediaPosting|DiscussionForumPosting)$/i.test(
          type,
        ),
    );
    const headline = typeof record.headline === "string" ? record.headline.trim() : "";
    if (article || (record["@type"] === undefined && headline)) {
      result.title ||= headline || (typeof record.name === "string" ? record.name.trim() : "");
      if (!result.author) {
        result.author = extractJsonLdAuthor(record.author);
      }
      if (!result.publishedAt && typeof record.datePublished === "string") {
        result.publishedAt = record.datePublished.trim() || undefined;
      }
    }
    if (record["@graph"] !== undefined) visit(record["@graph"]);
  };

  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = script.textContent?.trim();
    if (!raw) continue;
    try {
      visit(JSON.parse(raw));
    } catch {
      // Ignore malformed structured data blocks.
    }
  }
  return result;
}

function readStructuredMetadata(doc: Document): StructuredMetadata {
  const jsonLd = readJsonLd(doc);
  const rawAuthor =
    jsonLd.author || readMeta(doc, ["article:author", "og:article:author", "author"]);
  return {
    title: readMeta(doc, ["og:title"]) || jsonLd.title || readMeta(doc, ["twitter:title"]),
    author: rawAuthor && !/^https?:\/\//i.test(rawAuthor) ? rawAuthor : undefined,
    publishedAt:
      jsonLd.publishedAt || readMeta(doc, ["article:published_time", "og:article:published_time"]),
  };
}

function formatPublishedAt(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  // Format ISO-8601 timestamps into a readable local string; leave human-readable labels as-is.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleString();
  }
  return trimmed;
}

function cleanBilibiliTitle(value: string): string {
  return value.replace(/\s*(?:[-–—|]\s*哔哩哔哩|_哔哩哔哩_bilibili)\s*$/, "").trim();
}

function cleanXTitle(value: string): string {
  const trimmed = value
    .replace(/^[（(]\d+[）)]\s*/, "")
    .replace(/\s*\/\s*(?:X|Twitter)\s*$/i, "")
    .trim();
  if (!trimmed || /^(?:X|Twitter)$/i.test(trimmed)) return "";
  if (/^X\.\s*It['’]s what['’]s happening/i.test(trimmed)) return "";
  return trimmed;
}

const X_TITLE_PATTERNS: readonly RegExp[] = [
  /^(.*?)\s+on\s+(?:X|Twitter):\s*["“「『]([\s\S]*?)["”」』]\s*(?:\/\s*(?:X|Twitter))?\s*$/i,
  /^X\s*上的\s*(.+?)\s*[:：]\s*["“「『]([\s\S]*?)["”」』]\s*(?:\/\s*(?:X|Twitter))?\s*$/,
  /^(.+?)\s*在\s*X\s*上\s*[:：]\s*["“「『]([\s\S]*?)["”」』]\s*(?:\/\s*(?:X|Twitter))?\s*$/,
  /^Xユーザーの\s*(.+?)(?:さん)?\s*[:：]\s*["“「『]([\s\S]*?)["”」』]\s*(?:\/\s*(?:X|Twitter))?\s*$/,
  /^(.+?)\s*[:：]\s*["“「『]([\s\S]*?)["”」』]\s*\/\s*(?:X|Twitter)\s*$/i,
];

function parseXTabTitle(raw: string): { author?: string; title?: string } {
  const stripped = raw.replace(/^[（(]\d+[）)]\s*/, "").trim();
  for (const pattern of X_TITLE_PATTERNS) {
    const match = stripped.match(pattern);
    if (match) {
      return {
        author: match[1]?.trim() || undefined,
        title: match[2]?.trim() || undefined,
      };
    }
  }
  const authorOnly = stripped.match(/^(.+?)\s+on\s+(?:X|Twitter)\s*$/i);
  if (authorOnly) {
    const author = authorOnly[1]!.replace(/\s*\(@[^)]+\)\s*$/, "").trim();
    return { author: author || undefined };
  }
  return {};
}

function extractXAuthor(scope: ParentNode | null): string | undefined {
  const name = scope?.querySelector<HTMLElement>(SELECTORS.author);
  if (!name) return undefined;
  const lines = (name.innerText || name.textContent || "")
    .split("\n")
    .map((part) => part.trim())
    .filter((part) => part && part !== "·");
  const display = lines.find((part) => !part.startsWith("@"));
  if (display) return display;
  return lines[0]?.replace(/^@/, "") || undefined;
}

function tweetSnippet(element: HTMLElement | null | undefined): string | undefined {
  const normalized = element?.textContent?.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return Array.from(normalized).slice(0, 80).join("").trim();
}

function findArticleTime(
  source: HTMLElement | null,
  outerArticle: HTMLElement | null,
  prose: HTMLElement | null | undefined,
): string | undefined {
  const scope = outerArticle ?? source;
  if (!scope) return undefined;
  const owned = Array.from(scope.querySelectorAll<HTMLTimeElement>("time")).find((time) => {
    const owner = time.closest("article");
    return !prose?.contains(time) && (!owner || owner === scope || owner === source);
  });
  return owned?.getAttribute("datetime")?.trim() || owned?.textContent?.trim() || undefined;
}

function resolveXDetails(
  doc: Document,
  url: Pick<PageUrl, "pathname">,
  context: {
    source?: HTMLElement | null;
    root?: HTMLElement;
    isTweet?: boolean;
    headingText?: string;
    tweetText?: HTMLElement | null;
    articleProse?: HTMLElement;
  } = {},
): { title: string; author: string; publishedAt?: string } {
  // Tier 1: structured metadata (og:* / JSON-LD).
  const structured = readStructuredMetadata(doc);
  const parsedOg = structured.title ? parseXTabTitle(structured.title) : {};
  const structuredTitle =
    parsedOg.title ?? (parsedOg.author ? undefined : cleanXTitle(structured.title || ""));
  const structuredAuthor = structured.author;

  // Tier 2: platform semantic selectors.
  const source = context.source ?? findSource(doc, url);
  const semanticTitle = context.isTweet
    ? tweetSnippet(context.tweetText)
    : context.headingText ||
      source?.querySelector<HTMLElement>(SELECTORS.articleTitle)?.textContent?.trim();
  // Logged-in X wraps twitterArticleReadView (itself an <article>) inside an outer tweet <article>
  // that owns the author header and <time> footer.
  const outerArticle = context.isTweet
    ? null
    : (source?.parentElement?.closest<HTMLElement>("article") ?? null);
  const semanticAuthor = extractXAuthor(source) || extractXAuthor(outerArticle);

  // Tier 3: <h1> / document.title / URL handle.
  const heading = context.isTweet
    ? undefined
    : context.root?.querySelector("h1")?.textContent?.trim();
  const parsedTab = parseXTabTitle(doc.title);
  const cleanTab = cleanXTitle(doc.title);
  const handle = url.pathname.match(/^\/([^/]+)\/status(?:es)?\//)?.[1];

  return {
    title: structuredTitle || semanticTitle || heading || parsedTab.title || cleanTab || "X 文章",
    author:
      structuredAuthor || semanticAuthor || parsedOg.author || parsedTab.author || handle || "X",
    publishedAt:
      structured.publishedAt ||
      (context.isTweet
        ? undefined
        : findArticleTime(
            source,
            outerArticle,
            context.articleProse ?? source?.querySelector<HTMLElement>(SELECTORS.articleBody),
          )),
  };
}

export function pageDetails(
  root?: HTMLElement,
  doc: Document = document,
  url: Pick<PageUrl, "hostname" | "pathname"> = location,
): { title: string; author: string } {
  if (isWechatPage(url)) {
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
  }
  if (isBilibiliPage(url)) {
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
  }
  return resolveXDetails(doc, url, {
    root,
    isTweet: root?.dataset.contentKind === "tweet",
  });
}

function findSource(doc: Document, url: Pick<PageUrl, "pathname">): HTMLElement | null {
  const main = doc.querySelector("main");
  if (!main) return null;
  const readView = main.querySelector<HTMLElement>(SELECTORS.articleView);
  if (readView) return readView;
  const id = statusId(url);
  if (id) {
    const articles = Array.from(main.querySelectorAll<HTMLElement>("article"));
    const exact = articles.find((article) =>
      Array.from(article.querySelectorAll<HTMLAnchorElement>("a[href]")).some(
        (link) => link.closest("article") === article && statusId(link) === id,
      ),
    );
    if (exact) return exact;
    if (articles.length === 1) return articles[0]!;

    // A repost URL can wrap the original post without a permalink of its own.
    // Accept the sole outer thread item, or the leading repost wrapper when replies follow.
    const outerArticles = articles.filter((article) => !article.parentElement?.closest("article"));
    const isRepostWrapper = (article: HTMLElement): boolean =>
      !!article.querySelector("article") &&
      !Array.from(article.querySelectorAll<HTMLAnchorElement>("a[href]")).some(
        (link) => link.closest("article") === article && !!statusId(link),
      );
    const primaryOuter =
      outerArticles.length === 1
        ? outerArticles[0]!
        : outerArticles[0] && isRepostWrapper(outerArticles[0])
          ? outerArticles[0]
          : null;
    if (!primaryOuter) return null;
    const primaryContent = primaryOuter.querySelector(
      `${SELECTORS.tweetBody}, ${SELECTORS.tweetMedia}`,
    );
    return primaryContent?.closest<HTMLElement>("article") ?? null;
  }
  return (
    main.querySelector<HTMLElement>('[data-testid="article"]') ??
    main.querySelector<HTMLElement>('article[role="article"]') ??
    main.querySelector<HTMLElement>("article")
  );
}

function isExcludedProseNode(element: HTMLElement, source: HTMLElement): boolean {
  let current: HTMLElement | null = element;
  while (current && current !== source) {
    if (
      current.hidden ||
      current.getAttribute("aria-hidden") === "true" ||
      current.matches(PROSE_EXCLUDE_SELECTOR) ||
      (source.tagName === "ARTICLE" && current.tagName === "ARTICLE")
    ) {
      return true;
    }
    const marker = `${current.id} ${current.className} ${current.dataset.testid || ""}`;
    if (PROSE_EXCLUDE_TOKEN.test(marker)) return true;
    current = current.parentElement;
  }
  return false;
}

function depthFrom(element: HTMLElement, ancestor: HTMLElement): number {
  let depth = 0;
  let current: HTMLElement | null = element;
  while (current && current !== ancestor) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

function linkDensity(element: HTMLElement): number {
  const total = (element.textContent || "").replace(/\s+/g, "").length;
  if (total === 0) return 1;
  let linked = 0;
  for (const anchor of element.querySelectorAll("a")) {
    linked += (anchor.textContent || "").replace(/\s+/g, "").length;
  }
  return Math.min(1, linked / total);
}

// With no explicit body marker, score proper-descendant containers by paragraph text length
// with ancestor-depth decay and link-density penalty so stray comments do not pull in chrome.
function findArticleProse(source: HTMLElement): HTMLElement | null {
  const scores = new Map<HTMLElement, { score: number; count: number; depth: number }>();
  for (const paragraph of source.querySelectorAll<HTMLParagraphElement>("p")) {
    if (isExcludedProseNode(paragraph, source)) continue;
    const textLen = (paragraph.textContent || "").replace(/\s+/g, " ").trim().length;
    if (textLen === 0) continue;
    let container = paragraph.parentElement;
    let level = 0;
    while (container && container !== source) {
      if (isExcludedProseNode(container, source)) break;
      const weight = level === 0 ? 1 : level === 1 ? 0.5 : 1 / (level * 3);
      const entry = scores.get(container) ?? {
        score: 0,
        count: 0,
        depth: depthFrom(container, source),
      };
      entry.score += textLen * weight;
      entry.count += 1;
      scores.set(container, entry);
      container = container.parentElement;
      level += 1;
    }
  }
  let best: HTMLElement | null = null;
  let bestScore = 0;
  let bestCount = 0;
  let bestDepth = -1;
  for (const [container, entry] of scores) {
    if (entry.count < 2) continue;
    const finalScore = entry.score * (1 - linkDensity(container));
    if (finalScore <= 0) continue;
    if (
      finalScore > bestScore ||
      (finalScore === bestScore &&
        (entry.count > bestCount || (entry.count === bestCount && entry.depth > bestDepth)))
    ) {
      best = container;
      bestScore = finalScore;
      bestCount = entry.count;
      bestDepth = entry.depth;
    }
  }

  // A long section can outscore its parent even when neighboring sections contain prose.
  const section =
    best?.tagName === "SECTION"
      ? best
      : best?.parentElement?.tagName === "SECTION"
        ? best.parentElement
        : null;
  const sectionGroup = section?.parentElement;
  if (
    sectionGroup &&
    sectionGroup !== source &&
    source.contains(sectionGroup) &&
    Array.from(sectionGroup.children).some((sibling) => {
      if (!(sibling instanceof HTMLElement) || sibling === section || sibling.tagName !== "SECTION")
        return false;
      const entry = scores.get(sibling);
      if (!entry || linkDensity(sibling) >= 0.5) return false;
      return entry.count >= 2 || (sibling.textContent || "").replace(/\s+/g, "").length >= 40;
    })
  ) {
    return sectionGroup;
  }
  return best;
}

function resolveTweetTimestamp(
  source: HTMLElement,
  url: Pick<PageUrl, "pathname">,
): string | undefined {
  const time = source.querySelector<HTMLTimeElement>("time");
  const id = statusId(url);
  const dateLink = Array.from(
    source.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'),
  ).find((link) => link.pathname.match(STATUS_PATH)?.[1] === id && link.innerText.includes("·"));
  const datetime = time?.getAttribute("datetime");
  if (datetime) {
    const parsed = new Date(datetime);
    if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleString();
  }
  return time?.textContent?.trim() || dateLink?.innerText?.trim() || undefined;
}

function findArticleCover(
  source: HTMLElement,
  prose: HTMLElement,
): HTMLElement | HTMLImageElement | null {
  const cover = source.querySelector<HTMLElement>(SELECTORS.articleCover);
  if (cover) return prose.contains(cover) ? null : cover;
  return (
    Array.from(source.querySelectorAll<HTMLImageElement>("img")).find(
      (image) =>
        !prose.contains(image) && resolveImageUrl(image, xNormalizeOptions).includes("/media/"),
    ) ?? null
  );
}

const wechatAdapter: SiteAdapter = {
  name: "wechat",
  match(url) {
    return isWechatPage(url) && /^\/s(?:\/[^/]+|\/?$)/.test(url.pathname);
  },
  extract(doc, url) {
    const body = doc.querySelector<HTMLElement>("#js_content");
    const structured = readStructuredMetadata(doc);
    const title = structured.title || doc.querySelector("#activity-name")?.textContent?.trim();
    if (!title || !body || !hasBodyContent(body)) return null;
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
      kind: "wechat",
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

const bilibiliAdapter: SiteAdapter = {
  name: "bilibili",
  match(url) {
    return isBilibiliPage(url) && /^\/opus\/\d+\/?$/.test(url.pathname);
  },
  extract(doc, url) {
    const source = doc.querySelector<HTMLElement>(".bili-opus-view");
    const body = source?.querySelector<HTMLElement>(".opus-module-content");
    const structured = readStructuredMetadata(doc);
    const title =
      cleanBilibiliTitle(structured.title || "") ||
      source?.querySelector(".opus-module-title__text")?.textContent?.trim();
    if (!title || !body || !hasBodyContent(body)) return null;
    const domAuthor = source?.querySelector(".opus-module-author__name")?.textContent?.trim();
    const author = structured.author || domAuthor || "B 站";
    const publishedAt =
      source?.querySelector(".opus-module-author__pub__text")?.textContent?.trim() ||
      structured.publishedAt;
    return {
      kind: "bilibili",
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

const xAdapter: SiteAdapter = {
  name: "x",
  match(url) {
    return (
      isXPage(url) && (STATUS_PATH.test(url.pathname) || /^\/i\/articles\/[^/]+/.test(url.pathname))
    );
  },
  extract(doc, url) {
    const source = findSource(doc, url);
    if (!source) return null;

    const articleBody = source.querySelector<HTMLElement>(SELECTORS.articleBody);
    const articleSignal =
      source.matches(SELECTORS.articleView) ||
      !!source.querySelector(`${SELECTORS.articleTitle}, ${SELECTORS.articleCover}`);
    const explicitTweet = source.querySelector('[data-testid="tweetText"]');
    const prose = articleBody ?? (explicitTweet ? null : findArticleProse(source));

    if (prose) {
      if (!hasBodyContent(prose)) return null;
      const titleElement = source.querySelector<HTMLElement>(SELECTORS.articleTitle);
      const details = resolveXDetails(doc, url, {
        source,
        articleProse: prose,
        headingText: titleElement?.textContent?.trim(),
      });
      return {
        kind: "article",
        title: details.title,
        author: details.author,
        publishedAt: details.publishedAt,
        metaParts: [formatPublishedAt(details.publishedAt)],
        cover: findArticleCover(source, prose),
        body: prose,
        sourceUrl: canonicalUrl(url),
        normalizeOptions: {
          ...xNormalizeOptions,
          exclude: titleElement ?? undefined,
          shouldSkip(element) {
            return (
              !!xNormalizeOptions.shouldSkip?.(element) ||
              (!articleBody && isExcludedProseNode(element, prose))
            );
          },
        },
      };
    }

    if (statusId(url) && !articleSignal) {
      const tweetText = source.querySelector<HTMLElement>(SELECTORS.tweetBody);
      const media = Array.from(source.querySelectorAll<HTMLImageElement>(SELECTORS.tweetMedia));
      if (!tweetText && media.length === 0) return null;
      const name = source.querySelector<HTMLElement>(SELECTORS.author);
      const heading =
        name?.innerText.trim().replace(/\s+/g, " ") ||
        source.innerText
          .split("\n")
          .map((part) => part.trim())
          .find(Boolean) ||
        "X 帖子";
      const publishedAt = resolveTweetTimestamp(source, url);
      const details = resolveXDetails(doc, url, { source, isTweet: true, tweetText });
      return {
        kind: "tweet",
        title: details.title,
        author: details.author,
        publishedAt,
        metaParts: publishedAt ? [publishedAt] : [],
        heading,
        body: tweetText,
        bodyClassName: "x-pdf-tweet-text",
        media,
        sourceUrl: canonicalUrl(url),
        normalizeOptions: { ...xNormalizeOptions, preserveWhitespace: true },
      };
    }

    // An unrecognized article layout must not include its surrounding X controls.
    return null;
  },
};

export const SITE_ADAPTERS: readonly SiteAdapter[] = [wechatAdapter, bilibiliAdapter, xAdapter];

export function isSupportedPage(url: Pick<PageUrl, "hostname" | "pathname"> = location): boolean {
  return SITE_ADAPTERS.some((adapter) => adapter.match(url));
}

export function extractDocument(
  doc: Document = document,
  url: PageUrl = location,
): ExtractedDocument | null {
  const adapter = SITE_ADAPTERS.find((item) => item.match(url));
  return adapter ? adapter.extract(doc, url) : null;
}

export function renderDocument(
  extracted: ExtractedDocument,
  doc: Document = document,
): HTMLDivElement | null {
  const root = doc.createElement("div");
  root.dataset.contentKind = extracted.kind;
  const options = extracted.normalizeOptions;

  if (extracted.cover) {
    if (extracted.cover instanceof HTMLImageElement) {
      copyImage(root, extracted.cover, options);
    } else {
      appendReadingContent(extracted.cover, root, options);
    }
  }

  const heading = doc.createElement("h1");
  heading.textContent = extracted.heading ?? extracted.title;
  root.append(heading);

  const metaItems =
    extracted.metaParts ??
    (extracted.kind === "tweet"
      ? [extracted.publishedAt]
      : [extracted.author, extracted.publishedAt]);
  const metaText = metaItems
    .map((item) => item?.trim())
    .filter((value, index, values): value is string => !!value && values.indexOf(value) === index)
    .join(" · ");
  if (metaText) {
    const meta = doc.createElement("p");
    meta.className = "x-pdf-meta";
    meta.textContent = metaText;
    root.append(meta);
  }

  let hasReadingContent = false;
  if (extracted.body) {
    const prose = doc.createElement("div");
    prose.className = extracted.bodyClassName ?? "x-pdf-body";
    appendReadingContent(extracted.body, prose, options);
    if (hasBodyContent(prose)) {
      root.append(prose);
      hasReadingContent = true;
    }
  }

  if (extracted.media) {
    for (const sourceImage of extracted.media) {
      const figure = doc.createElement("figure");
      copyImage(figure, sourceImage, options);
      if (hasBodyContent(figure)) {
        root.append(figure);
        hasReadingContent = true;
      }
    }
  }

  if (!hasReadingContent) return null;

  const footer = doc.createElement("p");
  footer.className = "x-pdf-source";
  const link = doc.createElement("a");
  link.href = extracted.sourceUrl;
  link.textContent = extracted.sourceUrl;
  footer.append("查看原文：", link);
  root.append(footer);

  root.dataset.documentTitle = extracted.title;
  root.dataset.documentAuthor = extracted.author || "";
  return root;
}

export function extractContent(
  doc: Document = document,
  url: PageUrl = location,
): HTMLDivElement | null {
  const extracted = extractDocument(doc, url);
  return extracted ? renderDocument(extracted, doc) : null;
}
