import type { AssetRef } from "./ir";
import { findSiteMetaByHost, hostMatchesPattern } from "../sites/meta";

export const MESSAGE_FETCH_IMAGE = "x-pdf:fetch-image";

// Keep privileged background image fetches strictly limited to each supported site's HTTPS CDN.
export function canProxyImage(pageHostname: string, imageUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const meta = findSiteMetaByHost(pageHostname);
  if (!meta) return false;
  return meta.allowedCdnHosts.some((pattern) => hostMatchesPattern(url.hostname, pattern));
}

export type ProxyImageFetcher = (url: string) => Promise<{ dataUrl?: string; error?: string }>;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("图片编码失败"));
    reader.readAsDataURL(blob);
  });
}

export async function embedImageAsDataUrl(
  url: string,
  pageHostname: string,
  proxyFetch?: ProxyImageFetcher,
): Promise<string> {
  if (url.startsWith("data:")) return url;
  if (canProxyImage(pageHostname, url) && proxyFetch) {
    // The extension worker fetches allowlisted CDN images without page CORS restrictions.
    const result = await proxyFetch(url);
    if (!result?.dataUrl) throw new Error(result?.error || "图片下载失败");
    return result.dataUrl;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) throw new Error("响应不是图片");
    return await blobToDataUrl(blob);
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveAssetsAsDataUrls(
  assets: readonly AssetRef[],
  pageHostname: string,
  proxyFetch?: ProxyImageFetcher,
): Promise<Map<string, string>> {
  const uniqueUrls = [...new Set(assets.map((asset) => asset.url))];
  const pairs = await Promise.all(
    uniqueUrls.map(async (url) => {
      try {
        return [url, await embedImageAsDataUrl(url, pageHostname, proxyFetch)] as const;
      } catch (error) {
        throw new Error(`图片无法嵌入：${url}`, { cause: error });
      }
    }),
  );
  return new Map(pairs);
}
