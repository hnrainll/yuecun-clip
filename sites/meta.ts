import type { SiteMeta } from "./types";

export const WECHAT_META: SiteMeta = {
  id: "wechat",
  pageHosts: ["mp.weixin.qq.com"],
  matches: ["https://mp.weixin.qq.com/*"],
  hostPermissions: ["https://mmbiz.qpic.cn/*", "https://mmbiz.qlogo.cn/*"],
  allowedCdnHosts: ["mmbiz.qpic.cn", "mmbiz.qlogo.cn"],
  fabBottomPx: 32,
};

export const BILIBILI_META: SiteMeta = {
  id: "bilibili",
  pageHosts: ["www.bilibili.com"],
  matches: ["https://www.bilibili.com/*"],
  hostPermissions: ["https://*.hdslb.com/*"],
  allowedCdnHosts: ["hdslb.com", ".hdslb.com"],
  fabBottomPx: 32,
};

export const X_META: SiteMeta = {
  id: "x",
  pageHosts: ["x.com", ".x.com", "twitter.com", ".twitter.com"],
  matches: ["*://twitter.com/*", "*://*.twitter.com/*", "*://x.com/*", "*://*.x.com/*"],
  hostPermissions: [],
  allowedCdnHosts: [],
  fabBottomPx: 150,
};

export const SITE_METAS: readonly SiteMeta[] = [WECHAT_META, BILIBILI_META, X_META];

export const ALL_CONTENT_MATCHES: string[] = SITE_METAS.flatMap((site) => [...site.matches]);
export const ALL_HOST_PERMISSIONS: string[] = SITE_METAS.flatMap((site) => [
  ...site.hostPermissions,
]);

export function hostMatchesPattern(hostname: string, pattern: string): boolean {
  return pattern.startsWith(".") ? hostname.endsWith(pattern) : hostname === pattern;
}

export function matchesSiteHost(meta: SiteMeta, hostname: string): boolean {
  return meta.pageHosts.some((pattern) => hostMatchesPattern(hostname, pattern));
}

export function findSiteMetaByHost(hostname: string): SiteMeta | undefined {
  return SITE_METAS.find((meta) => matchesSiteHost(meta, hostname));
}
