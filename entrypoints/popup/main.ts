import { MESSAGE_EXPORT, type ExporterId } from "../../exporters/types";

const status = document.querySelector<HTMLElement>("#status");

async function save(exporterId: ExporterId): Promise<void> {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (!tab?.id) {
    if (status) status.textContent = "没有找到当前标签页";
    return;
  }

  try {
    const started = await browser.tabs.sendMessage(tab.id, {
      type: MESSAGE_EXPORT,
      exporterId,
    });
    if (status) {
      status.textContent = started
        ? exporterId === "html"
          ? "HTML 已开始下载"
          : "正在打开打印对话框"
        : exporterId === "html"
          ? "HTML 导出失败，请查看页面按钮提示"
          : "当前页面没有可导出的正文";
    }
  } catch {
    if (status) status.textContent = "请先打开 X 推文正页、X 文章、微信公众号或 B 站文章";
  }
}

document.querySelector<HTMLButtonElement>("#save")?.addEventListener("click", () => {
  void save("pdf-paper");
});
document.querySelector<HTMLButtonElement>("#save-long")?.addEventListener("click", () => {
  void save("pdf-long");
});
document.querySelector<HTMLButtonElement>("#save-html")?.addEventListener("click", () => {
  void save("html");
});
