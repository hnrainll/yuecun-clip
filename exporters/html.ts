import { resolveAssetsAsDataUrls, type ProxyImageFetcher } from "../core/assets";
import type { ReadingDocument } from "../core/ir";
import { renderDocumentToDom } from "./dom-render";
import type { DocumentExporter } from "./types";
import { readingCss } from "./typography";

const HTML_CSS = `
  :root { color-scheme: light dark; }
  html { scroll-behavior: auto; }
  body { margin: 0; background: #f5f7f9; }
  .article {
    width: min(100% - 32px, 740px);
    margin: 36px auto;
    padding: 44px 48px 52px;
    background: #fff;
    border: 1px solid #e6ebef;
    border-radius: 16px;
  }
  ${readingCss(".article")}
  .article > h1 { margin-bottom: 0.55em; }
  .article > .x-pdf-meta { margin-bottom: 1.15em; }
  @media (max-width: 700px) {
    body { background: #fff; }
    .article { width: 100%; margin: 0; padding: 26px 20px 42px; border: 0; border-radius: 0; }
  }
  @media (prefers-color-scheme: dark) {
    body { background: #0f1419; }
    .article {
      background: #15202b;
      border-color: #253746;
      --reader-text: #e7edf2;
      --reader-muted: #9aabba;
      --reader-border: #334653;
      --reader-link: #77bdf0;
    }
  }
`;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char] ?? char;
  });
}

function cleanFilePart(value: string, maxLength: number): string {
  const safe = value
    .replace(/^\(\d+\)\s*/, "")
    .replace(/[\\/:*?"<>|“”‘’：？／＼｜＊＜＞]/g, " ")
    .split("")
    .filter((char) => char.charCodeAt(0) > 31)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(safe)
    .slice(0, maxLength)
    .join("")
    .trim()
    .replace(/[. ]+$/, "");
}

function fileName(title: string, author: string): string {
  const safeTitle = cleanFilePart(title, 72) || "X 文章";
  const safeAuthor = cleanFilePart(author, 24) || "X";
  const random = Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${safeTitle}-${safeAuthor}-${random}.html`;
}

export async function createStandaloneHtml(
  reading: ReadingDocument,
  options: {
    doc?: Document;
    pageHostname?: string;
    proxyFetch?: ProxyImageFetcher;
  } = {},
): Promise<{ html: string; filename: string }> {
  const pageHostname = options.pageHostname ?? location.hostname;
  const assetUrlMap = await resolveAssetsAsDataUrls(
    reading.assets,
    pageHostname,
    options.proxyFetch,
  );
  const root = renderDocumentToDom(reading, {
    doc: options.doc,
    includePostHeader: false,
    assetUrlMap,
    omitImageLoadHints: true,
  });
  root.className = "article";
  const title = reading.title || "X 文章";
  const author = reading.author || "X";
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(title)}</title>
<style>${HTML_CSS}</style>
</head>
<body>${root.outerHTML}</body>
</html>`;
  return { html, filename: fileName(title, author) };
}

export function downloadHtml(html: string, filename: string, doc: Document = document): void {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  doc.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const htmlExporter: DocumentExporter = {
  id: "html",
  label: "保存单个 HTML",
  async export(reading, ctx) {
    ctx.onProgress?.("正在嵌入图片…");
    const file = await createStandaloneHtml(reading, {
      doc: ctx.doc,
      pageHostname: ctx.pageHostname,
      proxyFetch: ctx.proxyFetch,
    });
    downloadHtml(file.html, file.filename, ctx.doc);
    return true;
  },
};
