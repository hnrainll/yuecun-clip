import type { PageUrl, PublishedAt } from "./ir";

export interface StructuredMetadata {
  title?: string;
  author?: string;
  publishedAt?: string;
}

export function canonicalUrl(url: Pick<PageUrl, "origin" | "pathname">): string {
  return new URL(url.pathname, url.origin).href;
}

export function hasDomContent(element: HTMLElement): boolean {
  return !!element.textContent?.trim() || !!element.querySelector("img");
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

export function readStructuredMetadata(doc: Document): StructuredMetadata {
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

export function formatPublishedAt(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  // Format ISO-8601 timestamps into a readable local string; leave human-readable labels as-is.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleString();
  }
  return trimmed;
}

export function buildPublishedAt(raw: string | undefined): PublishedAt | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return {
    raw: trimmed,
    display: formatPublishedAt(trimmed) ?? trimmed,
  };
}

export function dedupeMetaParts(parts: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of parts) {
    const trimmed = item?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}
