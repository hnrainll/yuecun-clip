// Keep privileged image downloads limited to each supported site's image CDN.
export function imageMessageType(pageHostname: string, imageUrl: string): string | null {
  const url = new URL(imageUrl);
  if (url.protocol !== "https:") return null;
  if (
    pageHostname === "mp.weixin.qq.com" &&
    ["mmbiz.qpic.cn", "mmbiz.qlogo.cn"].includes(url.hostname)
  )
    return "x-pdf:wechat-image";
  if (
    pageHostname === "www.bilibili.com" &&
    (url.hostname === "hdslb.com" || url.hostname.endsWith(".hdslb.com"))
  )
    return "x-pdf:bilibili-image";
  return null;
}
