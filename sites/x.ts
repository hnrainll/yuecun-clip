import type { PageUrl } from "../core/ir";
import {
  canonicalUrl,
  formatPublishedAt,
  hasDomContent,
  readStructuredMetadata,
} from "../core/metadata";
import {
  imageUrl as resolveImageUrl,
  type ContentOptions,
  type ImageKind,
} from "../core/normalize";
import { findArticleProse, isExcludedProseNode } from "../core/prose";
import { matchesSiteHost, X_META } from "./meta";
import type { SiteAdapter } from "./types";

const STATUS_PATH = /\/status(?:es)?\/(\d+)/;
const QUOTED_POST =
  '[data-slot="embedded-tweet-frame"], [data-testid="quoteTweet"], [role="link"]:not(article):has([data-testid="User-Name"]):has(a[href*="/status/"])';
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

function classifyXImage(_image: HTMLImageElement, url: string): ImageKind {
  if (url.includes("/profile_images/")) return "skip";
  if (url.includes("/emoji/")) return "emoji";
  return "content";
}

export const xNormalizeOptions: ContentOptions = {
  quoteSource(element) {
    if (!element.matches(QUOTED_POST)) return undefined;
    const permalink = Array.from(element.querySelectorAll<HTMLAnchorElement>("a[href]")).find(
      (link) =>
        matchesSiteHost(X_META, link.hostname) &&
        STATUS_PATH.test(link.pathname) &&
        !!link.textContent?.trim(),
    );
    return permalink?.href;
  },
  shouldSkip(element) {
    return (
      element.hasAttribute("data-post-avatar") ||
      element.hasAttribute("data-engagement-action") ||
      X_SKIP_TEST_IDS.has(element.dataset.testid || "")
    );
  },
  classifyImage: classifyXImage,
};

function statusId(url: Pick<PageUrl, "pathname">): string | null {
  return url.pathname.match(STATUS_PATH)?.[1] ?? null;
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

function extractXAuthor(
  scope: ParentNode | null,
  articleProse?: HTMLElement | null,
): string | undefined {
  const name = Array.from(scope?.querySelectorAll<HTMLElement>(SELECTORS.author) ?? []).find(
    (candidate) => !articleProse?.contains(candidate) && !candidate.closest(QUOTED_POST),
  );
  if (!name) return undefined;
  const lines = (name.innerText || name.textContent || "")
    .split("\n")
    .map((part) => part.trim())
    .filter((part) => part && part !== "·");
  const display = lines.find((part) => !part.startsWith("@"));
  if (display) return display;
  return lines[0]?.replace(/^@/, "") || undefined;
}

const QUOTE_HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";
const QUOTE_PROSE_BOUNDARY = "p, section, article, [data-block], .longform-unstyled";
const MAX_QUOTE_HEADER_DEPTH = 6;
const MAX_QUOTE_CARD_DEPTH = 3;

function isValidQuoteCandidate(frame: HTMLElement): boolean {
  return (
    !frame.querySelector(QUOTE_HEADING_SELECTOR) &&
    frame.querySelectorAll(SELECTORS.author).length === 1 &&
    !frame.querySelector(QUOTED_POST)
  );
}

function findStatusPermalink(container: HTMLElement): HTMLAnchorElement | undefined {
  return Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]")).find(
    (link) =>
      matchesSiteHost(X_META, link.hostname) &&
      /\/status(?:es)?\/\d+\/?$/.test(link.pathname) &&
      !!link.textContent?.trim(),
  );
}

function hasQuoteBody(node: Node, excluded: readonly HTMLElement[] = []): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    return !!node.textContent?.replace(/[\s·•|,/\\:-]+/g, "");
  }
  if (
    !(node instanceof HTMLElement) ||
    excluded.includes(node) ||
    node.hidden ||
    node.getAttribute("aria-hidden") === "true" ||
    node.matches('button, script, style, template, [data-testid="Tweet-User-Avatar"]') ||
    xNormalizeOptions.shouldSkip?.(node)
  ) {
    return false;
  }
  const { display, visibility } = getComputedStyle(node);
  if (display === "none" || visibility === "hidden") return false;
  if (node instanceof HTMLImageElement) {
    const url = resolveImageUrl(node, xNormalizeOptions);
    return !!url && classifyXImage(node, url) === "content";
  }
  return Array.from(node.childNodes).some((child) => hasQuoteBody(child, excluded));
}

function findUnmarkedArticleQuotes(prose: HTMLElement): Map<HTMLElement, string> {
  const quotes = new Map<HTMLElement, string>();
  for (const author of prose.querySelectorAll<HTMLElement>(SELECTORS.author)) {
    if (author.closest(QUOTED_POST)) continue;

    // Step 1: climb from the language-agnostic User-Name marker to find its status permalink.
    let header = author.parentElement;
    let permalink: HTMLAnchorElement | undefined;
    for (let depth = 0; header && header !== prose && depth < MAX_QUOTE_HEADER_DEPTH; depth++) {
      if (!isValidQuoteCandidate(header)) {
        header = null;
        break;
      }
      permalink = findStatusPermalink(header);
      if (permalink) break;
      header = header.parentElement;
    }
    if (!header || header === prose || !permalink) continue;

    // Step 2: if the smallest wrapper only holds byline + permalink, climb up to include
    // the sibling card body without crossing into surrounding article sections.
    let card: HTMLElement | null = header;
    if (!hasQuoteBody(header, [author, permalink])) {
      card = null;
      let branch = header;
      for (let depth = 0; depth < MAX_QUOTE_CARD_DEPTH; depth++) {
        const ancestor = branch.parentElement;
        if (
          !ancestor ||
          ancestor === prose ||
          ancestor.matches(QUOTE_PROSE_BOUNDARY) ||
          !isValidQuoteCandidate(ancestor)
        ) {
          break;
        }
        const siblings = Array.from(ancestor.childNodes).filter(
          (node) => node !== branch && hasQuoteBody(node),
        );
        if (siblings.length === 0) {
          branch = ancestor;
          continue;
        }
        const [body] = siblings;
        // A markerless card can have a separate preview wrapper. Standalone paragraphs
        // and neighboring prose blocks do not establish that they belong to the quote.
        if (
          siblings.length === 1 &&
          body instanceof HTMLElement &&
          (body.tagName === "DIV" || body.matches(SELECTORS.tweetBody)) &&
          !body.matches(QUOTE_PROSE_BOUNDARY)
        ) {
          card = ancestor;
        }
        break;
      }
    }
    if (card && !quotes.has(card)) {
      quotes.set(card, permalink.href);
    }
  }
  return quotes;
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
  const articleProse =
    context.articleProse ?? source?.querySelector<HTMLElement>(SELECTORS.articleBody);
  const semanticAuthor =
    extractXAuthor(source, articleProse) || extractXAuthor(outerArticle, articleProse);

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
      (context.isTweet ? undefined : findArticleTime(source, outerArticle, articleProse)),
  };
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

export const xAdapter: SiteAdapter = {
  meta: X_META,
  tier: "site",
  match(url) {
    return (
      matchesSiteHost(X_META, url.hostname) &&
      (STATUS_PATH.test(url.pathname) || /^\/i\/articles\/[^/]+/.test(url.pathname))
    );
  },
  pageDetails(doc, url, root) {
    const details = resolveXDetails(doc, url, {
      root,
      isTweet: root?.dataset.contentKind === "post",
    });
    return { title: details.title, author: details.author };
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
      if (!hasDomContent(prose)) return null;
      const unmarkedQuotes = findUnmarkedArticleQuotes(prose);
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
          quoteSource(element) {
            return unmarkedQuotes.get(element) ?? xNormalizeOptions.quoteSource?.(element);
          },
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
        kind: "post",
        title: details.title,
        author: details.author,
        publishedAt,
        metaParts: publishedAt ? [publishedAt] : [],
        heading,
        body: tweetText,
        preserveWhitespace: true,
        media,
        sourceUrl: canonicalUrl(url),
        normalizeOptions: { ...xNormalizeOptions, preserveWhitespace: true },
      };
    }

    // An unrecognized article layout must not include its surrounding X controls.
    return null;
  },
};
