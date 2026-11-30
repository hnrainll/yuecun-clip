import { imageMessageType } from "../utils/image-source";

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(async (message, sender) => {
    if (!["x-pdf:wechat-image", "x-pdf:bilibili-image"].includes(message?.type)) return;
    if (!sender.tab?.url) return;
    try {
      if (typeof message.url !== "string") throw new Error("无效的图片地址");
      const url = new URL(message.url);
      if (imageMessageType(new URL(sender.tab.url).hostname, url.href) !== message.type)
        throw new Error("不支持的图片地址或来源页面");
      const response = await fetch(url.href, {
        signal: AbortSignal.timeout(20000),
        credentials: "omit",
        redirect: "error",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) throw new Error("响应不是图片");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192)
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      return { dataUrl: `data:${blob.type};base64,${btoa(binary)}` };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "图片下载失败" };
    }
  });
});
