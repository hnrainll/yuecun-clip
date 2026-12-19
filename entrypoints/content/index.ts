import { MESSAGE_FETCH_IMAGE } from "../../core/assets";
import { PRINT_CSS, resetPrintSession } from "../../exporters/pdf";
import { getExporter } from "../../exporters/registry";
import { MESSAGE_EXPORT, type ExporterId } from "../../exporters/types";
import { ALL_CONTENT_MATCHES, findSiteMetaByHost } from "../../sites/meta";
import { extractReadingDocument, isSupportedPage } from "../../sites/registry";

export default defineContentScript({
  matches: ALL_CONTENT_MATCHES,
  main() {
    const STYLE_ID = "x-pdf-print-style";
    const HTML_BUTTON_ID = "x-pdf-html-fab";
    const fabBottom = findSiteMetaByHost(location.hostname)?.fabBottomPx ?? 150;
    const buttonCss = `
      #${HTML_BUTTON_ID} {
        position: fixed;
        right: 23px;
        bottom: ${fabBottom}px;
        z-index: 99999;
        display: grid;
        place-items: center;
        width: 48px;
        height: 48px;
        padding: 0;
        border: none;
        border-radius: 50%;
        background: #1d9bf0;
        color: #fff;
        cursor: pointer;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
      }
      #${HTML_BUTTON_ID}:hover { background: #1a8cd8; }
      #${HTML_BUTTON_ID}:disabled { cursor: wait; opacity: 0.75; }
      #${HTML_BUTTON_ID}[data-state="error"] { background: #d92d20; }
      #${HTML_BUTTON_ID} svg { width: 23px; height: 23px; pointer-events: none; }
      @media (max-width: 700px) {
        #${HTML_BUTTON_ID} { right: 20px; }
      }
    `;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = PRINT_CSS + buttonCss;
    document.head.append(style);

    let htmlButton: HTMLButtonElement | null = null;
    let htmlSaving = false;
    let notice: HTMLDivElement | null = null;

    function showError(message: string): void {
      notice?.remove();
      notice = document.createElement("div");
      notice.setAttribute("role", "alert");
      notice.textContent = message;
      notice.style.cssText = `position:fixed;right:24px;bottom:${fabBottom + 60}px;max-width:320px;padding:14px 18px;background:#fff;color:#b42318;border:1px solid #fda29b;border-radius:12px;box-shadow:0 2px 10px #0002;z-index:100000;font:14px/1.6 sans-serif`;
      document.body.append(notice);
      const current = notice;
      window.setTimeout(() => current.remove(), 12000);
    }

    function setHtmlStatus(label: string, state = "idle"): void {
      if (!htmlButton) return;
      htmlButton.title = label;
      htmlButton.setAttribute("aria-label", label);
      htmlButton.dataset.state = state;
      htmlButton.disabled = state === "loading";
    }

    const proxyFetch = (url: string) =>
      browser.runtime.sendMessage({ type: MESSAGE_FETCH_IMAGE, url });

    async function runExport(exporterId: ExporterId): Promise<boolean> {
      const exporter = getExporter(exporterId);
      if (!exporter || !isSupportedPage()) return false;

      if (exporter.id === "html") {
        if (htmlSaving) return false;
        htmlSaving = true;
        notice?.remove();
        setHtmlStatus("正在读取正文…", "loading");
        try {
          let reading = extractReadingDocument();
          for (let attempt = 0; !reading && attempt < 10; attempt++) {
            await new Promise((resolve) => window.setTimeout(resolve, 500));
            reading = extractReadingDocument();
          }
          if (!reading) {
            throw new Error(
              "未识别到完整正文，请等待文章加载完成后重试；若仍失败，请保留当前页面以便检查。",
            );
          }
          const ok = await exporter.export(reading, {
            doc: document,
            pageHostname: location.hostname,
            proxyFetch,
            onProgress: (label) => setHtmlStatus(label, "loading"),
          });
          if (ok) setHtmlStatus("已开始下载 HTML");
          return ok;
        } catch (error) {
          console.error("[x-pdf] HTML 导出失败", error);
          setHtmlStatus("HTML 导出失败", "error");
          showError(error instanceof Error ? error.message : "HTML 导出失败，请重试");
          return false;
        } finally {
          htmlSaving = false;
          window.setTimeout(() => {
            setHtmlStatus("保存单个 HTML");
          }, 3000);
        }
      }

      const reading = extractReadingDocument();
      if (!reading) {
        console.warn("[x-pdf] 未找到可导出的正文");
        return false;
      }
      return exporter.export(reading, {
        doc: document,
        pageHostname: location.hostname,
        proxyFetch,
      });
    }

    window.addEventListener("afterprint", resetPrintSession);

    function sync(): void {
      if (isSupportedPage()) {
        if (htmlButton) return;
        htmlButton = document.createElement("button");
        htmlButton.id = HTML_BUTTON_ID;
        htmlButton.type = "button";
        htmlButton.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3"/></svg>';
        setHtmlStatus("保存单个 HTML");
        htmlButton.addEventListener("click", () => {
          void runExport("html");
        });
        document.body.append(htmlButton);
      } else if (htmlButton) {
        htmlButton.remove();
        htmlButton = null;
      }
    }

    sync();
    // X updates routes in its own JavaScript world, so observe the rendered page as well.
    let lastUrl = location.href;
    const observer = new MutationObserver(() => {
      if (lastUrl === location.href) return;
      lastUrl = location.href;
      resetPrintSession();
      sync();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("popstate", () => {
      lastUrl = location.href;
      resetPrintSession();
      sync();
    });

    browser.runtime.onMessage.addListener((message) => {
      if (message?.type === MESSAGE_EXPORT && typeof message.exporterId === "string") {
        return runExport(message.exporterId as ExporterId);
      }
    });
  },
});
