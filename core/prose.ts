// Generic prose container discovery used as fallback when no explicit body selector matches.
const PROSE_EXCLUDE_SELECTOR =
  'aside, nav, footer, header, [role="complementary"], [role="navigation"], [role="button"], [role="dialog"], [data-testid="reply"], [data-testid="User-Name"]';
const PROSE_EXCLUDE_TOKEN =
  /(?:^|[-_\s])(comments?|replies|reply|recommend\w*|related|sidebar|promo)(?:$|[-_\s])/i;

export function isExcludedProseNode(element: HTMLElement, source: HTMLElement): boolean {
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

export function linkDensity(element: HTMLElement): number {
  const total = (element.textContent || "").replace(/\s+/g, "").length;
  if (total === 0) return 1;
  let linked = 0;
  for (const anchor of element.querySelectorAll("a")) {
    linked += (anchor.textContent || "").replace(/\s+/g, "").length;
  }
  return Math.min(1, linked / total);
}

// Score proper-descendant containers by paragraph text length with ancestor-depth decay
// and link-density penalty so stray comments do not pull in surrounding chrome.
export function findArticleProse(source: HTMLElement): HTMLElement | null {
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
