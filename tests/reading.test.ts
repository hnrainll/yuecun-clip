import { canProxyImage } from "../core/assets";
import type { PageUrl, ReadingDocument } from "../core/ir";
import { appendReadingContent, normalizeToBlocks, type ContentOptions } from "../core/normalize";
import { matchAdapter } from "../core/pipeline";
import { renderBlocksToFragment, renderDocumentToDom } from "../exporters/dom-render";
import { createStandaloneHtml } from "../exporters/html";
import { EXPORTERS, getExporter } from "../exporters/registry";
import { readingCss } from "../exporters/typography";
import {
  BILIBILI_GOODS_LINK_EVENT,
  BILIBILI_GOODS_LINK_RESPONSE_ATTR,
  copyBilibiliGoodsLink,
} from "../sites/bilibili-goods-link";
import {
  extractReadingDocument,
  isSupportedPage,
  pageDetails,
  SITE_ADAPTERS,
} from "../sites/registry";
import type { SiteAdapter } from "../sites/types";
import {
  bilibiliOpusFixture,
  PIXEL_DATA,
  wechatArticleFixture,
  wechatEmojiPlaceholderFixture,
  wechatImagePostFixture,
  xArticleFallbackProseFixture,
  xArticleFixture,
  xArticleLinkOnlyFallbackFixture,
  xLoggedInArticleFixture,
  xTweetFixture,
} from "./fixtures";
interface CorpusEntry {
  url: string;
  expected: {
    kind: string;
    title: string;
    author?: string;
    publishedAt?: string;
    text: string;
    images: string[];
    paragraphs?: { text: string; links: string[]; lineBreaks?: number }[];
    quotedPost?: { url: string; title: string };
    styleEvidence?: { number: string; first: string; second: string; highlight: string };
    codeBlocks?: { text: string; background: string; accents: string[] }[];
    videos?: { url: string; title: string; cover: string }[];
    products?: {
      url: string;
      title: string;
      price: string;
      label: string;
      action: string;
      cover: string;
    }[];
  };
  layout: {
    selector: string;
    viewport: number;
    width: number;
    nodes: Record<string, string>[];
  };
}

const realPageHtmls = import.meta.glob<string>("./real-pages/*.html", {
  eager: true,
  query: "?raw",
  import: "default",
});
const realPageCorpora = import.meta.glob<CorpusEntry[]>("./real-pages/*-corpus.json", {
  eager: true,
  import: "default",
});
const realBilibiliHtml = realPageHtmls["./real-pages/bilibili.html"];
const realWechatHtml = realPageHtmls["./real-pages/wechat.html"];
const realXHtml = realPageHtmls["./real-pages/x.html"];
const realXRepostHtml = realPageHtmls["./real-pages/x-repost.html"];
const bilibiliCorpus = realPageCorpora["./real-pages/bilibili-corpus.json"];
const wechatCorpus = realPageCorpora["./real-pages/wechat-corpus.json"];
const xCorpus = realPageCorpora["./real-pages/x-corpus.json"];

const snapshots = import.meta.glob<string>("./real-pages/pages/*/*.html", {
  eager: true,
  query: "?raw",
  import: "default",
});

const passed: string[] = [];
const failed: string[] = [];
function check(condition: unknown, name: string): void {
  (condition ? passed : failed).push(name);
}

function normalize(html: string, options: ContentOptions = {}): HTMLDivElement {
  const source = document.createElement("div");
  source.innerHTML = html;
  document.body.append(source);
  const { blocks } = normalizeToBlocks(source, options);
  source.remove();
  const result = document.createElement("div");
  result.append(renderBlocksToFragment(blocks));
  return result;
}

function extractAndRender(url: PageUrl): { doc: ReadingDocument; dom: HTMLDivElement } | null {
  const doc = extractReadingDocument(document, url);
  if (!doc) return null;
  return { doc, dom: renderDocumentToDom(doc) };
}

function withMounted<T>(html: string, run: (container: HTMLDivElement) => T): T {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  try {
    return run(container);
  } finally {
    container.remove();
  }
}

// The extractor checks HTMLElement identity, so mount the snapshot in this browser realm.
// Preserve the original html/body attributes, direct child selectors and stylesheet order.
function withSnapshot(doc: Document, run: () => void): void {
  const previous = document.documentElement;
  doc.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.remove();
  doc.head.querySelector("style[data-offline-preview]")?.remove();
  document.replaceChild(doc.documentElement, previous);
  try {
    run();
  } finally {
    document.replaceChild(previous, document.documentElement);
  }
}

function withHeadTags<T>(title: string, tags: HTMLElement[], run: () => T): T {
  const previousTitle = document.title;
  document.title = title;
  for (const tag of tags) document.head.append(tag);
  try {
    return run();
  } finally {
    document.title = previousTitle;
    for (const tag of tags) tag.remove();
  }
}

function metaTag(attr: "property" | "name", key: string, content: string): HTMLMetaElement {
  const tag = document.createElement("meta");
  tag.setAttribute(attr, key);
  tag.content = content;
  return tag;
}

function jsonLdTag(content: string): HTMLScriptElement {
  const tag = document.createElement("script");
  tag.type = "application/ld+json";
  tag.textContent = content;
  return tag;
}

try {
  // 1. Core normalization behavior.
  const plain = normalize("<p>第一段<strong>强调</strong>。</p><p>第二段。</p>");
  const nested = normalize(`<section style="line-height:3;margin:100px;font-size:36px">
    <section><p><span>第一段<strong>强调</strong>。</span></p></section>
    <p><br></p><section><section><span>第二段。</span></section></section><p>&nbsp;</p>
  </section>`);
  check(plain.innerHTML === nested.innerHTML, "不同嵌套、源样式和空段落生成相同正文");
  check(!nested.querySelector("section, div, [style], [class]"), "正文不保留布局容器或源样式");

  const breaks = normalize("<p><br>A<br>B<br><br>C<br></p>");
  check(
    breaks.innerHTML === "<p>A<br>B</p><p>C</p>",
    "保留单次换行，连续换行转成段落，清除首尾空行",
  );
  const inline = normalize(
    '<p>Hello <span>world</span> <a href="https://example.com">link</a>.</p>',
  );
  check(inline.textContent === "Hello world link.", "行内节点的词间空格不丢失");
  const markedBreak = normalize("<p><em>A<br></em>B</p>");
  check(markedBreak.querySelector("em br"), "强调范围末尾的正文换行不会被误删");
  const marked = normalize(
    '<section style="font-weight:700"><p>甲</p><p><span style="font-style:italic">乙</span></p></section>',
  );
  check(
    marked.querySelectorAll("p > strong").length === 2 && !!marked.querySelector("em"),
    "块级及行内样式中的强调转换为语义",
  );
  check(!marked.querySelector("p p, strong p, em p"), "强调转换不生成嵌套段落");

  const semantics =
    normalize(`<h1>章节</h1><h2>小节</h2><blockquote><section>引用</section></blockquote>
    <ol start="3"><li>项目<ul><li>子项目</li></ul></li></ol>
    <table><tbody><tr><th colspan="2">表头</th></tr><tr><td>甲</td><td>乙</td></tr></tbody></table>
    <pre><code>  a\n\t b\n</code></pre>`);
  check(
    semantics.querySelector("h2")?.textContent === "章节" &&
      semantics.querySelector("h3")?.textContent === "小节",
    "正文标题保持层级，给文档标题预留 h1",
  );
  check(
    !!semantics.querySelector("blockquote p") &&
      !!semantics.querySelector("ol[start='3'] li ul li"),
    "保留引用及嵌套有序列表",
  );
  check(semantics.querySelector("th")?.getAttribute("colspan") === "2", "保留表格和合并单元格");
  const sparseTable = normalize(
    `<table>
      <thead><tr><th></th><th>列一</th><th>列二</th></tr></thead>
      <tbody>
        <tr><td rowspan="2">合并行</td><td><br></td><td>&nbsp;</td></tr>
        <tr><td colspan="2"></td></tr>
        <tr><td>尾行</td><td>值</td><td></td></tr>
      </tbody>
    </table>
    <table><tbody><tr><td></td><td><br></td></tr></tbody></table>`,
  );
  const sparseRows = Array.from(sparseTable.querySelectorAll("table tr"));
  check(
    sparseTable.querySelectorAll("table").length === 1 &&
      sparseRows.length === 4 &&
      sparseRows[0]?.children.length === 3 &&
      sparseRows[0].children[0]?.tagName === "TH" &&
      sparseRows[0].children[0].textContent === "" &&
      sparseRows[0].children[1]?.textContent === "列一" &&
      sparseRows[1]?.children.length === 3 &&
      sparseRows[1].children[1]?.textContent === "" &&
      sparseRows[2]?.children.length === 1 &&
      sparseRows[2].children[0]?.getAttribute("colspan") === "2" &&
      sparseRows[3]?.children.length === 3 &&
      sparseRows[3].children[2]?.textContent === "",
    "保留表格空单元格与跨行空行以维持列对齐，同时移除全空表格",
  );
  const tableWithEmptySections = normalize(`<table>
    <thead><tr><th colspan="2"></th></tr></thead>
    <tbody><tr><td></td><td><br></td></tr></tbody>
    <tbody><tr><td>甲</td><td>乙</td></tr></tbody>
    <tfoot><tr><td>&nbsp;</td><td></td></tr></tfoot>
  </table>`).querySelector("table");
  const emptyHeader = tableWithEmptySections?.querySelector("thead th");
  const bodies = tableWithEmptySections?.querySelectorAll("tbody");
  const footerCells = tableWithEmptySections?.querySelectorAll("tfoot td");
  check(
    emptyHeader?.getAttribute("colspan") === "2" &&
      emptyHeader.textContent === "" &&
      bodies?.length === 2 &&
      bodies[0]?.querySelectorAll("td").length === 2 &&
      bodies[0].textContent === "" &&
      bodies[1]?.textContent === "甲乙" &&
      footerCells?.length === 2 &&
      Array.from(footerCells).every((cell) => cell.textContent === ""),
    "表格含有正文时保留全空的表头、表体和表尾",
  );
  check(
    semantics.querySelector("pre")?.textContent === "  a\n\t b\n",
    "代码保留空格、制表符及换行",
  );
  const tweet = normalize("<div>第一行\n第二行</div>", { preserveWhitespace: true });
  check(tweet.textContent === "第一行\n第二行", "推文保留原始文本换行");

  const image = normalize(
    `<section><img src="${PIXEL_DATA}#placeholder" data-src="${PIXEL_DATA}" onerror="this.dataset.failed='1'"></section>`,
    { preferLazyImages: true },
  );
  check(
    image.querySelector("figure > img")?.getAttribute("src") === PIXEL_DATA,
    "懒加载图片使用真实资源并生成图片块",
  );
  const safe = normalize(
    '<p onclick="alert(1)">正文<script>alert(1)</script><a href="javascript:alert(1)">链接</a></p><iframe src="https://example.com"></iframe>',
  );
  check(
    !safe.querySelector("script, iframe, [onclick], a[href]"),
    "源脚本、事件与危险链接不进入阅读文档",
  );

  // 2. Task 1: flatten illegal block/flow elements inside headings.
  const nestedHeading = normalize(
    "<h2><section><p>第一</p><p><strong>第二</strong></p></section></h2><h3><div>Hello</div><div>World</div></h3><h4><ul><li>项</li></ul></h4><h5><div><hr></div></h5>",
  );
  check(
    !nestedHeading.querySelector("h2 p, h2 div, h3 p, h3 div, h4 ul, h4 li"),
    "标题内不产生 p/div/ul 等非法块级嵌套",
  );
  check(
    nestedHeading.querySelector("h2")?.innerHTML === "第一 <strong>第二</strong>" &&
      nestedHeading.querySelector("h3")?.textContent === "Hello World" &&
      nestedHeading.querySelector("h4")?.textContent === "项" &&
      !nestedHeading.querySelector("h5"),
    "标题压平保留行内强调、隔开相邻块文本并移除空标题",
  );

  // 3. Task 3: skip CSS-hidden nodes and avoid duplicate getComputedStyle calls.
  const hidden = normalize(
    `<p>可见</p><div style="display:none">隐藏块<img src="${PIXEL_DATA}"></div><span style="visibility:hidden">隐藏行内</span><p hidden>hidden属性</p><p aria-hidden="true">aria隐藏</p>`,
  );
  check(
    hidden.textContent === "可见" && hidden.querySelectorAll("img").length === 0,
    "跳过 display:none、visibility:hidden、hidden 与 aria-hidden 节点",
  );
  const originalGetComputedStyle = window.getComputedStyle;
  let styleCalls = 0;
  window.getComputedStyle = ((...args: Parameters<typeof getComputedStyle>) => {
    styleCalls += 1;
    return originalGetComputedStyle.apply(window, args);
  }) as typeof getComputedStyle;
  try {
    const perfSource = document.createElement("div");
    perfSource.innerHTML =
      '<section style="font-weight:700"><p><span>一</span><span>二</span></p><p><span>三</span></p></section>';
    document.body.append(perfSource);
    const elementCount = 1 + perfSource.querySelectorAll("*").length;
    const perfOut = document.createElement("div");
    appendReadingContent(perfSource, perfOut);
    perfSource.remove();
    check(styleCalls <= elementCount + 1, "样式透传避免对同一节点重复调用 getComputedStyle");
  } finally {
    window.getComputedStyle = originalGetComputedStyle;
  }

  // 4. Task 4: normalize.ts itself is site-agnostic without injected hooks.
  let replaceCount = 0;
  const selfReplacing = normalize('<p><span data-card="1">旧文本</span></p>', {
    replaceElement(element) {
      if (!element.hasAttribute("data-card")) return undefined;
      replaceCount += 1;
      const next = document.createElement("span");
      next.setAttribute("data-card", "1");
      next.textContent = "替换后文本";
      return next;
    },
  });
  check(
    replaceCount === 1 && selfReplacing.textContent === "替换后文本",
    "replaceElement 不会对替换产物重复递归触发",
  );
  const rawXLike = normalize(
    `<div data-testid="like">保留文本</div><img src="${PIXEL_DATA}#/profile_images/1.png" alt="a"><img src="${PIXEL_DATA}#/emoji/1.png" alt="e">`,
  );
  check(
    rawXLike.textContent?.includes("保留文本") && rawXLike.querySelectorAll("img").length === 2,
    "未注入钩子时 normalize 保持站点无关，不硬编码过滤 X 节点",
  );

  // 5. Shared typography checks.
  const style = document.createElement("style");
  style.textContent = readingCss(".html-reader") + readingCss("#pdf-reader");
  document.head.append(style);
  plain.className = "html-reader";
  nested.id = "pdf-reader";
  document.body.append(plain, nested);
  const first = plain.querySelector("p")!;
  const second = nested.querySelector("p")!;
  check(
    getComputedStyle(first).lineHeight === getComputedStyle(second).lineHeight &&
      getComputedStyle(first).marginBottom === getComputedStyle(second).marginBottom,
    "HTML 与 PDF 共用正文行高及段距",
  );
  const ratio =
    parseFloat(getComputedStyle(first).lineHeight) / parseFloat(getComputedStyle(first).fontSize);
  check(Math.abs(ratio - 1.65) < 0.01, "正文行高统一为 1.65，不继承源页面行高");
  const htmlHeading = document.createElement("h1");
  const htmlMeta = document.createElement("p");
  htmlMeta.className = "x-pdf-meta";
  const pdfHeading = document.createElement("h1");
  const pdfMeta = document.createElement("p");
  pdfMeta.className = "x-pdf-meta";
  plain.prepend(htmlHeading, htmlMeta);
  nested.prepend(pdfHeading, pdfMeta);
  check(
    getComputedStyle(htmlHeading).marginBottom === getComputedStyle(pdfHeading).marginBottom &&
      getComputedStyle(htmlMeta).marginBottom === getComputedStyle(pdfMeta).marginBottom,
    "HTML 与 PDF 共用标题及元信息下边距",
  );
  htmlHeading.remove();
  htmlMeta.remove();
  pdfHeading.remove();
  pdfMeta.remove();
  plain.style.width = "320px";
  plain.append(image);
  check(image.querySelector("img")!.getBoundingClientRect().width <= 320, "图片适应窄阅读区");
  plain.remove();
  nested.remove();

  // 6. URL matching (including X hostname validation and Bilibili /read exclusion).
  check(
    isSupportedPage(new URL("https://x.com/tester/status/123")) &&
      isSupportedPage(new URL("https://twitter.com/tester/statuses/123")) &&
      isSupportedPage(new URL("https://x.com/i/articles/abc")) &&
      !isSupportedPage(new URL("https://example.com/tester/status/123")) &&
      !isSupportedPage(new URL("https://x.com/home")),
    "X 仅在 x.com / twitter.com 的推文与文章页启用导出",
  );
  check(
    isSupportedPage(new URL("https://mp.weixin.qq.com/s/abc123")) &&
      isSupportedPage(new URL("https://mp.weixin.qq.com/s?__biz=MzA&mid=1")) &&
      !isSupportedPage(new URL("https://mp.weixin.qq.com/cgi-bin/home")),
    "微信仅在文章页启用导出",
  );
  check(
    isSupportedPage(
      new URL("https://www.bilibili.com/opus/1275777317582405632?spm_id_from=test"),
    ) &&
      !isSupportedPage(new URL("https://www.bilibili.com/opus/")) &&
      !isSupportedPage(new URL("https://www.bilibili.com/opus/123/comments")) &&
      !isSupportedPage(new URL("https://www.bilibili.com/read/cv123")) &&
      !isSupportedPage(new URL("https://www.bilibili.com/video/BV123")),
    "B 站仅在 opus 文章详情页启用导出",
  );

  // 7. WeChat adapter fixture.
  withMounted(wechatArticleFixture(), (container) => {
    const wechatUrl = new URL("https://mp.weixin.qq.com/s?__biz=MzA&mid=1");
    const wechat = extractAndRender(wechatUrl);
    check(
      wechat?.doc.siteId === "wechat" &&
        wechat.doc.kind === "article" &&
        wechat.doc.title === "微信测试文章" &&
        wechat.doc.author === "张三" &&
        wechat.dom.querySelector("h1")?.textContent === "微信测试文章" &&
        wechat.dom.querySelector(".x-pdf-meta")?.textContent === "张三 · 2026-12-01 09:00",
      "微信文章提取标题、去重元信息与 IR 字段",
    );
    check(
      wechat?.dom.querySelectorAll("img").length === 1 &&
        wechat.dom.querySelector("figure > img")?.getAttribute("src") ===
          `${PIXEL_DATA}#wechat-real` &&
        wechat.dom.textContent?.includes("[微笑]") &&
        wechat.dom.textContent?.includes("[愉快]"),
      "微信表情图转为文本，仅懒加载正文图进入 figure",
    );
    check(
      !wechat?.dom.textContent?.includes("隐藏占位") &&
        !wechat?.dom.textContent?.includes("防采集文字") &&
        wechat?.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === wechatUrl.href,
      "微信跳过隐藏节点并保留原文查询参数",
    );
    container.querySelector("#js_content")!.replaceChildren();
    check(extractReadingDocument(document, wechatUrl) === null, "微信正文未加载时拒绝导出");
  });

  // WeChat's chapter number lives in a centered section outside the two centered headings.
  const typographyEvidence = {
    number: "01",
    first: "你没能达到理想境界",
    second: "是因为你还不是那种能达到那里的人",
    highlight: "真正的改变比说服自己今年要更自律、更高效要深远得多。",
  };
  function checkWechatTypography(dom: Element | undefined, evidence: typeof typographyEvidence) {
    const blocks = Array.from(dom?.querySelector(".x-pdf-body")?.children ?? []);
    const number = blocks.find((block) => block.textContent === evidence.number);
    const headings = [number?.nextElementSibling, number?.nextElementSibling?.nextElementSibling];
    const accent = Array.from(
      dom?.querySelectorAll<HTMLElement>("[data-reader-accent]") ?? [],
    ).find((node) => node.textContent === evidence.highlight);
    check(
      number instanceof HTMLElement &&
        number.style.textAlign === "center" &&
        !!number.querySelector("em span[style*='font-size']") &&
        headings.every(
          (heading, index) =>
            heading instanceof HTMLElement &&
            heading.style.textAlign === "center" &&
            heading.textContent === (index === 0 ? evidence.first : evidence.second) &&
            !!heading.querySelector("[data-reader-accent]"),
        ),
      "微信真实章节保留居中、大号斜体编号和相邻的两行彩色标题",
    );
    check(
      !!accent?.closest("p") &&
        !!accent.closest("strong") &&
        accent.style.getPropertyValue("--reader-accent-light") === "rgb(0, 122, 170)",
      "微信蓝色加粗强调保留在原正文段落内",
    );
    const [first, second] = headings;
    if (dom && number && first && second) {
      const preview = document.createElement("div");
      preview.className = "wechat-style-test";
      const css = document.createElement("style");
      css.textContent = readingCss(".wechat-style-test");
      preview.append(css, dom);
      document.body.append(preview);
      try {
        const displayNumber = number.querySelector("em span");
        check(
          !!displayNumber &&
            Number.parseFloat(getComputedStyle(displayNumber).fontSize) >=
              Number.parseFloat(getComputedStyle(preview).fontSize) * 2 &&
            first.getBoundingClientRect().top - number.getBoundingClientRect().bottom < 8 &&
            second.getBoundingClientRect().top - first.getBoundingClientRect().bottom < 8,
          "微信导出样式将编号和两行章标题紧凑排列，并保持编号的相对字号",
        );
      } finally {
        dom.remove();
        preview.remove();
      }
    }
  }
  withMounted(
    `<h1 id="activity-name">章节排版</h1><div id="js_content" style="font-size:17px">
      <p>正文。<span style="color:rgb(0,122,170);font-weight:bold">${typographyEvidence.highlight}</span></p>
      <section style="text-align:center"><span style="font-size:40px;color:rgb(255,76,65);font-style:italic">01</span></section>
      <section style="text-align:justify"><h3 style="text-align:center"><span style="color:rgb(255,76,65)">${typographyEvidence.first}</span></h3></section>
      <section style="text-align:justify"><h3 style="text-align:center"><span style="color:rgb(255,76,65)">${typographyEvidence.second}</span></h3></section>
    </div>`,
    () =>
      checkWechatTypography(
        extractAndRender(new URL("https://mp.weixin.qq.com/s/iYhvAuFND19-SxkI87wybg"))?.dom,
        typographyEvidence,
      ),
  );

  // WeChat's table editor pads empty cells with <br> and an invisible SVG placeholder.
  withMounted(
    `<h1 id="activity-name">表格排版</h1><div id="js_content">
      <section style="text-align:center">
        <table><tbody>
          <tr>
            <td><section><p><span leaf=""><br></span></p><section style="line-height:0;color:rgba(0,0,0,0);width:0"><svg viewbox="0 0 1 1"><text x="-10" y="-10"><tspan leaf="">_</tspan></text></svg></section></section></td>
            <td><section><p><span leaf="">时间是成本</span></p></section></td>
            <td><section><p><span leaf="">时间是必须的投入</span></p></section></td>
            <td><section><p><span leaf="">时间是价值本身</span></p></section></td>
          </tr>
          <tr>
            <td><section><p><span leaf="">例子</span></p></section></td>
            <td><section><p><span leaf="">写代码、做报表、搜索信息</span></p></section></td>
            <td><section><p><span leaf="">建立信任、身体训练、培养品味</span></p></section></td>
            <td><section><p><span leaf="">陪伴孩子、旅行、恋爱、沉浸游戏</span></p></section></td>
          </tr>
        </tbody></table>
      </section>
    </div>`,
    () => {
      const rows = Array.from(
        extractAndRender(
          new URL("https://mp.weixin.qq.com/s/WBucHp4OXPegVVWfegmcXA"),
        )?.dom.querySelectorAll(".x-pdf-body table tr") ?? [],
      );
      const headerCells = Array.from(rows[0]?.children ?? []).map((cell) => cell.textContent);
      const bodyCells = Array.from(rows[1]?.children ?? []).map((cell) => cell.textContent);
      check(
        rows.length === 2 &&
          headerCells.length === 4 &&
          headerCells[0] === "" &&
          headerCells[1] === "时间是成本" &&
          headerCells[2] === "时间是必须的投入" &&
          headerCells[3] === "时间是价值本身" &&
          bodyCells.length === 4 &&
          bodyCells[0] === "例子" &&
          bodyCells[1] === "写代码、做报表、搜索信息",
        "微信表格保留空白占位单元格，不丢失列对齐且不泄漏隐藏 SVG 文本",
      );
    },
  );

  // WeChat articles often style italic callouts with translucent rgba() text colors.
  withMounted(
    `<h1 id="activity-name">半透明强调色</h1><div id="js_content">
      <section style="color: rgba(151, 67, 27, 0.75)">
        <p><em><span>一家公司花十倍的钱做品牌，未必能获得另一家公司十年积累的信誉。</span></em></p>
        <p><em><span><br></span></em></p>
        <p><em><span>一个月见一个人三十次，未必能获得十年间见三十次所建立的信任。</span></em></p>
      </section>
      <p>正文中的<span style="color: rgb(151, 67, 27)">「The Unscalable」</span>与<span style="color: rgba(255, 0, 0, 0.05)">极淡水印</span>及<span style="color: rgba(100, 100, 100, 0.75)">半透明灰</span>。</p>
      <pre style="background: rgba(0, 0, 0, 0.05)"><code>const x = 1;</code></pre>
    </div>`,
    () => {
      const dom = extractAndRender(
        new URL("https://mp.weixin.qq.com/s/WBucHp4OXPegVVWfegmcXA"),
      )?.dom;
      const accents = Array.from(dom?.querySelectorAll<HTMLElement>("[data-reader-accent]") ?? []);
      const translucentQuotes = accents.filter((node) => node.closest("em"));
      const solidHighlight = accents.find((node) => node.textContent === "「The Unscalable」");
      const pre = dom?.querySelector("pre");
      check(
        translucentQuotes.length === 2 &&
          translucentQuotes.every(
            (node) => node.style.getPropertyValue("--reader-accent-light") === "rgb(159, 103, 76)",
          ) &&
          solidHighlight?.style.getPropertyValue("--reader-accent-light") === "rgb(151, 67, 27)" &&
          accents.length === 3 &&
          !pre?.hasAttribute("data-code-surface"),
        "微信保留半透明强调色并区别于纯色强调，同时忽略极淡/中性半透明色及半透明代码底色",
      );
    },
  );

  withMounted(
    `<h1 id="activity-name">现代 CSS 强调色</h1><div id="js_content">
      <p><span style="color: color(display-p3 0.65 0.2 0.1)">纯色 P3</span>、
      <span style="color: color(display-p3 0.65 0.2 0.1 / 0.75)">半透明 P3</span>、
      <span style="color: oklch(0.45 0.15 30 / 0.8)">半透明 OKLCH</span>、
      <span style="color: color(display-p3 1 0 0 / 0.02)">极淡 P3</span>、
      <span style="color: oklch(0.45 0.15 30 / 0)">透明 OKLCH</span>。</p>
      <pre><code style="background: oklch(0.28 0.02 250); color: oklch(0.78 0.02 250)"><span style="color: color(display-p3 0.78 0.47 0.87)">const</span> x = 1; <span style="color: oklch(0.68 0 0)">// note</span></code></pre>
      <pre style="background: oklch(0.28 0.02 250 / 0.1)"><code>translucent bg</code></pre>
      <pre style="background: oklch(0.28 0.02 250 / 0.999)"><code>nearly opaque bg</code></pre>
    </div>`,
    () => {
      const dom = extractAndRender(new URL("https://mp.weixin.qq.com/s/modern-colors"))?.dom;
      const accents = Array.from(dom?.querySelectorAll<HTMLElement>("[data-reader-accent]") ?? []);
      const [opaque, translucent] = accents.map((node) =>
        node.style.getPropertyValue("--reader-accent-light"),
      );
      const [solidCode, translucentCode, nearlyOpaqueCode] = Array.from(
        dom?.querySelectorAll("pre") ?? [],
      );
      const codeTokens = Array.from(
        solidCode?.querySelectorAll<HTMLSpanElement>("code span") ?? [],
      );
      check(
        accents.map((node) => node.textContent).join("、") === "纯色 P3、半透明 P3、半透明 OKLCH" &&
          accents.every((node) => node.style.getPropertyValue("--reader-accent-dark")) &&
          opaque &&
          translucent &&
          opaque !== translucent,
        "微信导出保留 Display P3 和 OKLCH 强调色及其半透明效果，过滤极淡和全透明色",
      );
      check(
        !!solidCode?.hasAttribute("data-code-surface") &&
          !!solidCode.style.backgroundColor &&
          !!solidCode.style.color &&
          codeTokens.some((token) => token.textContent === "const" && !!token.style.color) &&
          codeTokens.some((token) => token.textContent === "// note" && !!token.style.color) &&
          !translucentCode?.hasAttribute("data-code-surface"),
        "代码块保留不透明 Display P3 和 OKLCH 底色与语法高亮，忽略半透明现代色底色",
      );
      check(
        nearlyOpaqueCode?.textContent === "nearly opaque bg" &&
          !nearlyOpaqueCode.hasAttribute("data-code-surface"),
        "代码块不会将 alpha 为 0.999 的现代色底色当作不透明颜色",
      );
    },
  );

  // WeChat's mdnice markup encodes code lines as nested <br> and indents as non-breaking spaces.
  withMounted(
    `<h1 id="activity-name">代码排版</h1><div id="js_content">
      <pre data-tool="mdnice编辑器"><code style="background:#282c34;color:#abb2bf"><span style="color:#c678dd"><span>while</span></span><span>&nbsp;</span><span style="color:#56b6c2">True</span>:<span><br></span><span>&nbsp; &nbsp; context = build_context()</span><span><br></span><span><br></span><span>&nbsp; &nbsp; done()</span><span><br></span></code></pre>
    </div>`,
    () => {
      const pre = extractAndRender(
        new URL("https://mp.weixin.qq.com/s/_dn6GRSLQ9i2CsyuBCrOWw"),
      )?.dom.querySelector("pre");
      check(
        pre?.textContent === "while True:\n    context = build_context()\n\n    done()\n",
        "微信代码保留原始行、空行及可复制的缩进",
      );
      check(
        pre?.style.backgroundColor === "rgb(40, 44, 52)" &&
          pre.style.color === "rgb(171, 178, 191)" &&
          pre.querySelector<HTMLSpanElement>("code span")?.style.color === "rgb(198, 120, 221)",
        "微信代码保留原背景、正文前景与语法高亮",
      );
    },
  );

  // Code with CSS classes retains neutral token colors and literal non-breaking spaces.
  withMounted(
    `<style>.wx-code { background: #282c34; color: #abb2bf; } .wx-kw { color: #c678dd; } .wx-comment { color: #999; }</style>
    <h1 id="activity-name">类高亮代码</h1><div id="js_content">
      <pre><code class="wx-code"><span class="wx-kw">const</span> label = "a&nbsp;b";<br><span class="wx-comment">// note</span></code></pre>
    </div>`,
    () => {
      const pre = extractAndRender(
        new URL("https://mp.weixin.qq.com/s/class-code-highlight"),
      )?.dom.querySelector("pre");
      check(
        pre?.textContent === 'const label = "a\u00a0b";\n// note',
        "微信普通代码保留字符串里的不换行空格",
      );
      const tokens = Array.from(pre?.querySelectorAll<HTMLSpanElement>("code span") ?? []);
      check(
        pre?.style.backgroundColor === "rgb(40, 44, 52)" &&
          tokens.some(
            (token) => token.textContent === "const" && token.style.color === "rgb(198, 120, 221)",
          ) &&
          tokens.some(
            (token) =>
              token.textContent === "// note" && token.style.color === "rgb(153, 153, 153)",
          ),
        "微信代码保留 CSS 类设置的彩色关键字和灰色注释",
      );
    },
  );
  check(
    normalize('<pre><code>label = "a&nbsp;b";</code></pre>').querySelector("pre")?.textContent ===
      'label = "a\u00a0b";',
    "通用代码提取保留字符串里的不换行空格",
  );

  // 8. Bilibili adapter fixture.
  withMounted(bilibiliOpusFixture(), (container) => {
    const biliUrl = new URL("https://www.bilibili.com/opus/1275777317582405632?spm_id_from=test");
    const bili = extractAndRender(biliUrl);
    check(
      bili?.doc.siteId === "bilibili" &&
        bili.doc.kind === "article" &&
        bili.dom.querySelector("h1")?.textContent === "B 站文章标题" &&
        bili.dom.querySelector(".x-pdf-meta")?.textContent ===
          "文章作者 · 编辑于 2026年11月29日 12:42" &&
        bili.dom.querySelector(".x-pdf-body strong")?.textContent === "强调" &&
        bili.dom.querySelector("h2")?.textContent === "小节" &&
        bili.dom.textContent?.includes("[doge]") &&
        bili.dom.textContent?.includes("最后一段"),
      "B 站文章保留标题、作者、时间、正文及表情文本",
    );
    check(
      bili?.dom.querySelectorAll("img").length === 1 &&
        bili.dom.querySelector("figure img")?.getAttribute("src") === PIXEL_DATA &&
        !bili.dom.textContent?.includes("分享投币控件") &&
        !bili.dom.textContent?.includes("评论不能导出") &&
        bili.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href ===
          "https://www.bilibili.com/opus/1275777317582405632",
      "B 站排除封面、评论与控件，并剥离原文链接查询参数",
    );
    container.querySelector(".opus-module-content")!.replaceChildren();
    check(extractReadingDocument(document, biliUrl) === null, "B 站正文未加载时拒绝导出");
  });

  // The player and GIF selectors and video identifiers come from the TapNow real page.
  withMounted(
    `<div class="bili-opus-view">
      <div class="opus-module-title__text">AI动画上院线！</div>
      <div class="opus-module-content">
        <p style="text-align:center"><strong>wuhu专题</strong></p>
        <div class="opus-para-pic center"><div class="opus-pic-view">
          <div class="bili-dyn-pic"><div class="bili-dyn-pic__img"><img src="${PIXEL_DATA}"></div>
            <span class="bili-dyn-pic__tag">动图</span>
          </div>
          <div class="opus-pic-view__caption">文|啊呜</div>
        </div></div>
        <p>视频前文</p>
        <div class="opus-para-link-card"><div class="video-card video-card--player">
          <div class="video-player-container" id="video-player-BV1saC1zcEJt" style="display:none"></div>
          <div class="video-player-cover" style="background-image:url('http://i0.hdslb.com/bfs/archive/b97cefdcfdfa77597daa873c10ed2d7c68cc2bf7.jpg')">
            <span class="video-player-duration">00:04/16:12</span>
            <span class="video-player-stat">4743观看</span><span class="video-player-stat">1弹幕</span>
            <div class="video-player-enter"><img src="${PIXEL_DATA}#play" alt="play"></div>
          </div>
          <div class="video-card-player-title">《疍家风云》 | AI 改变了动画人怎么拍电影？</div>
        </div></div>
        <p>视频后文</p>
      </div></div>`,
    () => {
      const result = extractAndRender(new URL("https://www.bilibili.com/opus/1283397019024490497"));
      const prose = result?.dom.querySelector(".x-pdf-body");
      const card = prose?.querySelector<HTMLAnchorElement>(
        'a[href="https://www.bilibili.com/video/BV1saC1zcEJt/"]',
      );
      const cover = "https://i0.hdslb.com/bfs/archive/b97cefdcfdfa77597daa873c10ed2d7c68cc2bf7.jpg";
      check(
        card?.querySelector("figure > img")?.getAttribute("src") === cover &&
          card.querySelector("figure > figcaption")?.textContent ===
            "《疍家风云》 | AI 改变了动画人怎么拍电影？" &&
          card.previousElementSibling?.textContent === "视频前文" &&
          card.nextElementSibling?.textContent === "视频后文" &&
          result?.doc.assets.some((asset) => asset.url === cover) &&
          prose?.querySelectorAll("img").length === 2 &&
          !/00:04\/16:12|观看|弹幕/u.test(prose.textContent),
        "B 站视频原位保留可点击封面和标题，播放器控件不进入正文",
      );
      const byline = prose?.querySelector<HTMLElement>("figure > figcaption > p");
      check(
        prose?.querySelector<HTMLElement>(":scope > p")?.style.textAlign === "center" &&
          byline?.textContent === "文|啊呜" &&
          byline.style.textAlign === "center" &&
          !prose.textContent.includes("动图"),
        "B 站保留来源段落居中和图片图注，动图角标不进入正文",
      );
    },
  );

  // The paragraph and URL styling come from the NVIDIA Bilibili article.
  withMounted(
    `<div class="bili-opus-view">
      <div class="opus-module-title__text">NVIDIA 推动无线网络成为物理 AI 平台</div>
      <div class="opus-module-content" style="white-space:pre-wrap">
        <p style="text-align:center"><span>阅读所有 NVIDIA GTC 华盛顿特区公告</span><span>\n</span><span>(</span><span style="color:var(--Bl5, #6188ff)">https://blogs.nvidia.cn/blog/gtc-washington-dc-2026-news/</span><span>)</span></p>
        <p><span style="white-space:normal">普通\n换行</span></p>
        <p><span>javascript:alert(1)</span> <a href="https://example.org/"><span>https://example.com/</span></a></p>
      </div>
    </div>`,
    () => {
      const result = extractAndRender(new URL("https://www.bilibili.com/opus/1283224176711172144"));
      const paragraphs = result?.dom.querySelectorAll<HTMLParagraphElement>(".x-pdf-body > p");
      const announcement = paragraphs?.[0];
      const link = announcement?.querySelector("a");
      const url = "https://blogs.nvidia.cn/blog/gtc-washington-dc-2026-news/";
      check(
        announcement?.style.textAlign === "center" &&
          announcement.querySelectorAll("br").length === 1 &&
          announcement.querySelector("br")?.nextSibling?.textContent === "(" &&
          link?.href === url &&
          link.textContent === url &&
          link.nextSibling?.textContent === ")",
        "B 站公告保留居中和网址前的原始换行，网址可以跳转且括号留在链接外",
      );
      check(
        paragraphs?.[1]?.textContent === "普通 换行" &&
          !paragraphs[1].querySelector("br") &&
          paragraphs[2]?.querySelectorAll("a").length === 1 &&
          paragraphs[2].querySelector("a")?.href === "https://example.org/",
        "B 站保留普通空白和现有链接，脚本地址保持为文本",
      );
    },
  );

  // The goods card selectors and destination come from the xQc Bilibili article.
  withMounted(
    `<div class="bili-opus-view">
      <div class="opus-module-title__text">有一种 Vibe Coding 方式，叫 xQc（我人麻了）</div>
      <div class="opus-module-content">
        <p>推荐前文</p>
        <div class="opus-para-link-card"><div class="bili-dyn-card-goods">
          <div class="bili-dyn-card-goods__mark"><span>UP主的推荐</span></div>
          <div class="bili-dyn-card-goods__wrap"><div class="bili-dyn-card-goods__one">
            <div class="bili-dyn-card-goods__one__cover"><img src="${PIXEL_DATA}"></div>
            <div class="bili-dyn-card-goods__one__detail">
              <div class="bili-dyn-card-goods__one__detail__name">小白都能学的AI编程实战：从0带你做出产品</div>
              <div class="bili-dyn-card-goods__one__detail__price"><span>¥599</span><span>起</span></div>
            </div>
            <div class="bili-dyn-card-goods__one__action"><button>去看看</button></div>
          </div></div>
        </div></div>
        <p>推荐后文</p>
      </div></div>`,
    (container) => {
      const url = new URL("https://www.bilibili.com/opus/1283122424626282533");
      const href = "https://www.bilibili.com/cheese/play/ss475098271";
      const title = "小白都能学的AI编程实战：从0带你做出产品";
      const source = container.querySelector(".bili-dyn-card-goods")!;
      const product = { name: title, jump_url: href };
      const props = { data: { items: [product] } };
      Object.assign(source, { __vue__: { $props: props } });
      document.addEventListener(BILIBILI_GOODS_LINK_EVENT, copyBilibiliGoodsLink, true);
      try {
        const result = extractAndRender(url);
        const card = result?.dom.querySelector("figure[data-layout=thumbnail]");
        check(
          card?.querySelector("img")?.src === PIXEL_DATA &&
            card.querySelector("figcaption strong")?.textContent === title &&
            card.querySelector("figcaption")?.textContent === `UP主的推荐${title}¥599起去看看` &&
            card.querySelector("a")?.href === href &&
            !container.querySelector(`[${BILIBILI_GOODS_LINK_RESPONSE_ATTR}]`) &&
            card.previousElementSibling?.textContent === "推荐前文" &&
            card.nextElementSibling?.textContent === "推荐后文",
          "B 站商品卡在原文位置保留图片、完整商品名、价格、购买页链接并清理临时属性",
        );
        product.jump_url = "javascript:alert(1)";
        const withoutLink = extractAndRender(url)?.dom.querySelector(
          "figure[data-layout=thumbnail]",
        );
        check(
          withoutLink?.querySelector("figcaption strong")?.textContent === title &&
            !withoutLink.querySelector("a[href]"),
          "B 站商品缺少安全跳转地址时保留卡片",
        );
      } finally {
        document.removeEventListener(BILIBILI_GOODS_LINK_EVENT, copyBilibiliGoodsLink, true);
      }
      const item = source.querySelector(".bili-dyn-card-goods__one")!;
      item.setAttribute("data-yuecun-goods-href", href);
      const readProductLink = () =>
        extractAndRender(url)?.dom.querySelector<HTMLAnchorElement>(
          "figure[data-layout=thumbnail] a",
        )?.href;
      const first = readProductLink();
      const second = readProductLink();
      check(
        first === href && second === href && item.getAttribute("data-yuecun-goods-href") === href,
        "同一份 B 站商品快照连续提取两次都保留商品链接",
      );
    },
  );

  // 9. X tweet and long article fixtures.
  withMounted(xTweetFixture(), () => {
    const tweetUrl = new URL("https://x.com/tester/status/123?s=20");
    const post = extractAndRender(tweetUrl);
    check(
      post?.doc.siteId === "x" &&
        post.doc.kind === "post" &&
        post.doc.author === "作者甲" &&
        !!post.dom.querySelector(".x-pdf-tweet-text strong") &&
        post.dom.textContent?.includes("😀") &&
        post.dom.querySelectorAll("img").length === 1 &&
        post.dom.querySelector("figure img")?.getAttribute("src") === `${PIXEL_DATA}#photo-1` &&
        !post.dom.textContent?.includes("回复不能导出") &&
        !post.dom.textContent?.includes("99") &&
        !post.dom.textContent?.includes("转发") &&
        post.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href ===
          "https://x.com/tester/status/123",
      "X 推文提取保留强调与表情、跳过头像和互动控件并排除回复",
    );
  });

  withMounted(xArticleFixture(), () => {
    const articleUrl = new URL("https://x.com/i/articles/999");
    const article = extractAndRender(articleUrl);
    check(
      article?.doc.siteId === "x" &&
        article.doc.kind === "article" &&
        article.dom.querySelectorAll("h1").length === 1 &&
        article.dom.querySelector("h1")?.textContent === "文章标题" &&
        article.dom.querySelector(".x-pdf-body h2")?.textContent === "小节 子标题" &&
        !article.dom.querySelector("h2 div, h2 p") &&
        !article.dom.querySelector(".x-pdf-meta") &&
        !article.dom.textContent?.includes("收藏控件") &&
        article.dom.querySelector("img")?.getAttribute("src") === `${PIXEL_DATA}#cover`,
      "X 长文保留封面与正文容器、标题不重复且压平小节嵌套",
    );
  });

  // 10. Task 2: findArticleProse scoring fallback.
  withMounted(xArticleFallbackProseFixture(), () => {
    const fallback = extractAndRender(new URL("https://x.com/i/articles/fallback"));
    check(
      fallback?.dom.querySelector("h1")?.textContent === "兜底长文标题" &&
        fallback.dom.textContent?.includes("第一段足够长的正文内容") &&
        fallback.dom.textContent?.includes("第二段足够长的正文内容") &&
        !fallback.dom.textContent?.includes("评论内容") &&
        !fallback.dom.textContent?.includes("短推荐") &&
        !fallback.dom.textContent?.includes("推荐阅读链接"),
      "findArticleProse 按长度与密度命中正文并排除评论与杂项段落",
    );
  });

  withMounted(xArticleLinkOnlyFallbackFixture(), () => {
    const linkOnly = extractReadingDocument(document, new URL("https://x.com/i/articles/links"));
    check(linkOnly === null, "findArticleProse 拒绝纯链接列表兜底");
  });

  // 11. Task 5: 3-tier metadata fallback & non-English X titles.
  const xStatusUrl = new URL("https://x.com/alice/status/777");
  withHeadTags('Alice on X: "English tweet title" / X', [], () => {
    const details = pageDetails(undefined, document, xStatusUrl);
    check(
      details.title === "English tweet title" && details.author === "Alice",
      "解析英文 X 页面标题与作者",
    );
  });
  withHeadTags('X 上的 张三: "中文推文标题" / X', [], () => {
    const details = pageDetails(undefined, document, xStatusUrl);
    check(
      details.title === "中文推文标题" && details.author === "张三",
      "解析中文 X 页面标题（X 上的 作者）",
    );
  });
  withHeadTags("李四在 X 上：“另一条中文推文” / X", [], () => {
    const details = pageDetails(undefined, document, xStatusUrl);
    check(
      details.title === "另一条中文推文" && details.author === "李四",
      "解析中文 X 页面标题（作者在 X 上）",
    );
  });
  withHeadTags("Xユーザーの太郎さん: 「日本語ツイート」 / X", [], () => {
    const details = pageDetails(undefined, document, xStatusUrl);
    check(
      details.title === "日本語ツイート" && details.author === "太郎",
      "解析日文 X 页面标题与作者",
    );
  });
  withMounted(xArticleFixture(), () => {
    withHeadTags(
      "兜底标题 / X",
      [
        metaTag("property", "og:title", "OG 优先标题"),
        jsonLdTag("{invalid json"),
        jsonLdTag(
          JSON.stringify({
            "@graph": [{ "@type": "Article", headline: "LD 标题", author: { name: "LD 作者" } }],
          }),
        ),
      ],
      () => {
        const details = pageDetails(undefined, document, new URL("https://x.com/i/articles/999"));
        check(
          details.title === "OG 优先标题" && details.author === "LD 作者",
          "og:* 与 JSON-LD 优先于语义选择器且容错非法 JSON",
        );
      },
    );
  });
  withHeadTags("普通页面", [metaTag("property", "og:title", "B 站 OG 标题 - 哔哩哔哩")], () => {
    const details = pageDetails(undefined, document, new URL("https://www.bilibili.com/opus/1"));
    check(details.title === "B 站 OG 标题", "B 站 og:title 剥离站点后缀");
  });

  // 12. DOM excerpts captured from public pages (local-only optional fixtures).
  if (realWechatHtml) {
    const realWechatTitle = "我用了五年，终于开始学会在不确定里工作";
    const realWechatUrl = "https://mp.weixin.qq.com/s/t3HSaovAF_kk_tNyAQMDpg";
    withHeadTags("", [metaTag("property", "og:title", realWechatTitle)], () => {
      withMounted(realWechatHtml, () => {
        const result = extractAndRender(new URL(realWechatUrl));
        check(
          result?.doc.siteId === "wechat" &&
            result.dom.querySelector("h1")?.textContent === realWechatTitle &&
            result.doc.author === "刘勿锋" &&
            result.dom.querySelector(".x-pdf-body h2")?.textContent === "一 在答案之前" &&
            result.dom.querySelector(".x-pdf-body p")?.textContent?.trim() === "有一个问题，" &&
            result.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realWechatUrl,
          "真实微信页面保留公众号、正文和小节标题",
        );
      });
    });
  }

  if (realBilibiliHtml) {
    const realBilibiliUrl = "https://www.bilibili.com/opus/907932915033178114";
    withMounted(realBilibiliHtml, () => {
      const result = extractAndRender(new URL(realBilibiliUrl));
      check(
        result?.doc.siteId === "bilibili" &&
          result.dom.querySelector("h1")?.textContent === "哔哩哔哩平台发布专栏内容操作手册" &&
          result.doc.author === "bili_40037357583" &&
          result.dom.querySelector(".x-pdf-meta")?.textContent?.includes("2024年03月12日 16:43") &&
          result.dom
            .querySelector(".x-pdf-body h2 strong")
            ?.textContent?.includes("通过浏览器进入哔哩哔哩平台") &&
          result.dom.querySelector(".x-pdf-body p")?.textContent?.trim() === "首先，打开浏览器" &&
          result.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realBilibiliUrl,
        "真实 B 站专栏保留作者、发布时间、强调和正文",
      );
    });
  }

  if (realXHtml) {
    const realXUrl = "https://x.com/NASA/status/1592772202289430528";
    withHeadTags("", [metaTag("property", "og:title", "NASA (@NASA) on X")], () => {
      withMounted(realXHtml, () => {
        const result = extractAndRender(new URL(realXUrl));
        const tweet = result?.dom.querySelector(".x-pdf-tweet-text");
        check(
          result?.doc.siteId === "x" &&
            result.doc.kind === "post" &&
            result.doc.author === "NASA" &&
            result.dom.querySelector(".x-pdf-meta")?.textContent === "2:50 PM · Nov 16, 2022" &&
            tweet?.textContent?.includes("We are going.\n\n") &&
            tweet.querySelector<HTMLAnchorElement>('a[href="https://x.com/NASA_SLS"]')
              ?.textContent === "@NASA_SLS" &&
            result.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realXUrl,
          "真实 X 推文通过正文类名提取换行、提及链接与发布时间",
        );
      });
    });
  }

  // 13. Compare the entire document against independently captured live-page content (when present locally).
  if (Object.keys(snapshots).length > 0 || wechatCorpus || xCorpus || bilibiliCorpus) {
    const seen = new Set<string>();
    for (const [site, corpus] of Object.entries({
      wechat: wechatCorpus ?? [],
      x: xCorpus ?? [],
      bilibili: bilibiliCorpus ?? [],
    })) {
      check(corpus.length >= 11, site + " 至少保留 11 个页面");
      for (const fixture of corpus) {
        const { url, expected } = fixture;
        check(!seen.has(url), url + " 样例地址唯一");
        seen.add(url);
        const name = new URL(url).pathname.split("/").pop();
        const path = `./real-pages/pages/${site}/${name}.html`;
        const html = snapshots[path];
        check(!!html, path + " 缺少快照");
        if (!html) continue;
        const doc = new DOMParser().parseFromString(html, "text/html");
        check(
          doc.querySelector('link[rel="canonical"]')?.getAttribute("href") === url,
          path + " 原文地址",
        );
        // Restore the site's src/data-src selection before replaying the offline copy.
        const embedded = new Set<string>();
        for (const image of doc.images) {
          const original = image.dataset.snapshotSrc;
          const address = image.dataset.src || original;
          if (address && image.getAttribute("src")?.startsWith("data:image/"))
            embedded.add(address);
          if (original) image.setAttribute("src", original);
          else image.removeAttribute("src");
          image.removeAttribute("data-snapshot-src");
        }
        for (const cover of doc.querySelectorAll<HTMLElement>("[data-snapshot-cover]")) {
          const address = cover.dataset.snapshotCover;
          if (!address) continue;
          if (cover.style.backgroundImage.startsWith('url("data:image/')) embedded.add(address);
          cover.style.backgroundImage = `url("${address}")`;
          cover.removeAttribute("data-snapshot-cover");
        }
        check(
          expected.images.every((src) => embedded.has(src)),
          path + " 缺少内嵌正文图片",
        );
        withSnapshot(doc, () => {
          const target = document.querySelector(fixture.layout.selector);
          if (target && innerWidth === fixture.layout.viewport) {
            const width = target.getBoundingClientRect().width;
            check(
              Math.abs(width - fixture.layout.width) < 1,
              url + " 正文宽度应为 " + fixture.layout.width + "，实际为 " + width,
            );
          }
          const probes = [
            target,
            target?.querySelector("p,section,span"),
            target?.querySelector("h1,h2,h3"),
            target?.querySelector("img"),
          ].filter((node): node is Element => !!node);
          check(probes.length === fixture.layout.nodes.length, url + " 样式核对节点数量");
          fixture.layout.nodes.forEach((expectedStyle, index) => {
            const node = probes[index];
            if (!node) return;
            const actual = getComputedStyle(node);
            const differences = Object.entries(expectedStyle)
              .filter(([key, value]) => Reflect.get(actual, key) !== value)
              .map(([key, value]) => key + " " + value + " → " + Reflect.get(actual, key));
            check(
              !differences.length,
              url + " " + node.tagName + " 样式 " + differences.join(", "),
            );
          });
          const reading = extractReadingDocument(document, new URL(url));
          const result = reading && renderDocumentToDom(reading);
          const corpusKind = reading
            ? reading.siteId === "x"
              ? reading.kind === "post"
                ? "tweet"
                : "article"
              : reading.siteId
            : undefined;
          check(corpusKind === expected.kind, url + " 文档类型");
          if (!reading || !result) return;
          const body = result.querySelector(".x-pdf-body, .x-pdf-tweet-text");
          if (expected.styleEvidence) checkWechatTypography(result, expected.styleEvidence);
          if (expected.codeBlocks) {
            const blocks = body?.querySelectorAll("pre");
            check(blocks?.length === expected.codeBlocks.length, url + " 代码块数量");
            expected.codeBlocks.forEach((code, index) => {
              const block = blocks?.[index];
              const tokens = Array.from(
                block?.querySelectorAll<HTMLSpanElement>("code span") ?? [],
              );
              check(
                block?.textContent === code.text &&
                  block.style.backgroundColor === code.background &&
                  code.accents.every((word) =>
                    tokens.some((token) => token.textContent === word && !!token.style.color),
                  ),
                url + " 代码块 " + (index + 1) + " 保留原始行、缩进、底色及语法高亮",
              );
            });
          }
          const compact = (text: string) => text.replace(/\s|\u200b|\u200c|\u200d|\ufeff/gu, "");
          const content = body?.cloneNode(true) as Element | undefined;
          content?.querySelectorAll(".x-pdf-quoted-post-source").forEach((link) => link.remove());
          const text = compact(content?.textContent ?? "");
          const images = Array.from(body?.querySelectorAll("img") ?? [], (image) => image.src);
          check(
            !!expected.text && text === expected.text,
            url + " 全文不一致，预期 " + expected.text.length + "，实际 " + text.length,
          );
          if (expected.paragraphs) {
            const paragraphs = Array.from(body?.querySelectorAll("p") ?? []);
            for (const [index, expectedParagraph] of expected.paragraphs.entries()) {
              const match = paragraphs.some((paragraph) => {
                if (compact(paragraph.textContent) !== expectedParagraph.text) return false;
                if (
                  expectedParagraph.lineBreaks !== undefined &&
                  paragraph.querySelectorAll("br").length !== expectedParagraph.lineBreaks
                ) {
                  return false;
                }
                const links = Array.from(
                  paragraph.querySelectorAll<HTMLAnchorElement>("a[href]"),
                  (link) => link.href,
                );
                return (
                  links.length === expectedParagraph.links.length &&
                  links.every((href, linkIndex) => href === expectedParagraph.links[linkIndex])
                );
              });
              check(match, url + " 段落 " + (index + 1) + " 应保留完整文字和段内链接");
            }
          }
          if (expected.quotedPost) {
            const card = body?.querySelector<HTMLQuoteElement>(".x-pdf-quoted-post");
            const source = card?.querySelector<HTMLAnchorElement>(".x-pdf-quoted-post-source");
            check(
              card?.cite === expected.quotedPost.url &&
                card.textContent.includes(expected.quotedPost.title) &&
                !!card.querySelector("img") &&
                source?.href === expected.quotedPost.url &&
                source.textContent === "查看原帖",
              url + " 引用原帖的封面、标题和链接应在同一个卡片内",
            );
          }
          if (expected.videos) {
            const cards = Array.from(
              body?.querySelectorAll<HTMLAnchorElement>(
                'a[href^="https://www.bilibili.com/video/"]:has(> figure)',
              ) ?? [],
            );
            check(cards.length === expected.videos.length, url + " 视频卡片数量");
            expected.videos.forEach((video, index) => {
              const card = cards[index];
              check(
                card?.href === video.url &&
                  card.querySelector("figcaption")?.textContent ===
                    video.title.replace(/[\t\r\n\f ]+/g, " ") &&
                  card.querySelector("img")?.src === video.cover,
                url + " 视频卡片应保留完整封面、标题及链接 " + video.url,
              );
            });
          }
          if (expected.products) {
            const cards = Array.from(body?.querySelectorAll("figure[data-layout=thumbnail]") ?? []);
            check(cards.length === expected.products.length, url + " 商品卡片数量");
            expected.products.forEach((product, index) => {
              const card = cards[index];
              const caption = card?.querySelector("figcaption");
              const action = caption?.querySelector("a");
              check(
                card?.querySelector("img")?.src === product.cover &&
                  caption?.querySelector("strong")?.textContent === product.title &&
                  caption.textContent ===
                    product.label + product.title + product.price + product.action &&
                  action?.href === product.url,
                url + " 商品卡片保留封面、标题、价格及准确目标 " + product.title,
              );
            });
            const replay = extractAndRender(new URL(url));
            const replayLinks = Array.from(
              replay?.dom.querySelectorAll<HTMLAnchorElement>("figure[data-layout=thumbnail] a") ??
                [],
            );
            check(
              replayLinks.length === expected.products.length &&
                expected.products.every(
                  (product, index) => replayLinks[index]?.href === product.url,
                ),
              url + " 同一原页快照再次提取时保留商品链接",
            );
          }
          check(
            images.length === expected.images.length &&
              images.every((src, index) => src === expected.images[index]),
            url +
              " 正文图片地址或顺序不一致，预期 " +
              expected.images.length +
              "，实际 " +
              images.length,
          );
          if (expected.kind === "tweet") {
            check(!!reading.title, url + " 推文标题");
          } else {
            check(result.querySelector("h1")?.textContent === expected.title, url + " 标题");
          }
          if (expected.author) {
            check(
              reading.author === expected.author,
              url + " 作者应为 " + expected.author + "，实际为 " + reading.author,
            );
          }
          const published = reading.publishedAt?.raw;
          check(
            published === expected.publishedAt,
            url + " 发布时间应为 " + expected.publishedAt + "，实际为 " + published,
          );
          check(
            result.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === url,
            url + " 原文链接",
          );
        });
      }
    }

    check(Object.keys(snapshots).length === seen.size, "所有 HTML 快照均应有对应的测试预期");
  }

  // 14. Additional regression layouts.
  if (realXRepostHtml) {
    const realXRepostUrl = new URL("https://x.com/NASA/status/2128678332552352132");
    withMounted(realXRepostHtml, () => {
      const result = extractAndRender(realXRepostUrl);
      check(
        result?.doc.kind === "post" &&
          result.dom
            .querySelector(".x-pdf-tweet-text")
            ?.textContent?.includes("After today’s flyby") &&
          !result.dom
            .querySelector(".x-pdf-tweet-text")
            ?.textContent?.includes("Europa Clipper is now") &&
          result.dom.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href ===
            realXRepostUrl.href,
        "真实 X 转发链接应提取主帖正文并保留转发地址",
      );
    });
  }

  withMounted(wechatEmojiPlaceholderFixture(), () => {
    const result = extractAndRender(new URL("https://mp.weixin.qq.com/s/emoji-regression"));
    const body = result?.dom.querySelector(".x-pdf-body")?.textContent;
    check(
      body?.includes("保留正文内容。") && !body.includes("Image") && !body.includes("图片"),
      "微信表情图的通用占位文字不应进入正文",
    );
  });

  withHeadTags("", [metaTag("property", "og:title", "图文帖标题")], () => {
    withMounted(wechatImagePostFixture(), () => {
      const result = extractAndRender(new URL("https://mp.weixin.qq.com/s/image-post-regression"));
      const body = result?.dom.querySelector(".x-pdf-body")?.textContent;
      check(
        result?.dom.querySelector("h1")?.textContent === "图文帖标题" &&
          result.dom.querySelector(".x-pdf-meta")?.textContent?.includes("2026-12-01") &&
          body?.includes("图文帖正文内容。") &&
          !body.includes("图文帖标题") &&
          !body.includes("2026-12-01"),
        "微信图文帖跳过正文内重复标题与日期并保留正文内容",
      );
    });
  });

  const xRegressionUrl = new URL("https://x.com/i/articles/regression");
  withMounted(
    `<main><div data-testid="twitterArticleReadView"><div>
      <h1>双章节长文</h1>
      <section><p>甲章首段有较长的正文，用于复现长章节压过共同正文容器的情况。</p><p>甲章末段</p></section>
      <section><p>乙章首段</p><p>乙章末段</p></section>
      <section class="comments"><p>评论不能进入正文</p></section>
    </div></div></main>`,
    () => {
      const result = extractAndRender(xRegressionUrl);
      const paragraphs = Array.from(result?.dom.querySelectorAll(".x-pdf-body p") ?? [], (p) =>
        p.textContent?.trim(),
      );
      check(
        paragraphs.join("|") ===
          "甲章首段有较长的正文，用于复现长章节压过共同正文容器的情况。|甲章末段|乙章首段|乙章末段",
        "X 长文兜底应保留两个正文同级章节",
      );
    },
  );

  withMounted(
    '<h1 id="activity-name">微信文章</h1><div id="js_content" style="display:none"><p>正文段落</p></div>',
    () => {
      const result = extractReadingDocument(
        document,
        new URL("https://mp.weixin.qq.com/s/regression"),
      );
      check(result === null, "微信正文完全隐藏时应拒绝生成空文档");
    },
  );

  withMounted(
    `<main><article><div data-testid="tweetPhoto"><img src="${PIXEL_DATA}" alt="正文图片"></div></article></main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/tester/status/123"));
      check(
        result?.doc.kind === "post" && !!result.dom.querySelector('figure img[alt="正文图片"]'),
        "只有图片的 X 推文仍可导出",
      );
    },
  );

  withHeadTags(
    "",
    [
      jsonLdTag(
        JSON.stringify({
          "@graph": [
            { "@type": "WebSite", name: "站点名称" },
            { "@type": "Article", headline: "文章标题" },
          ],
        }),
      ),
    ],
    () => {
      withMounted(
        '<main><div data-testid="twitterArticleReadView"><h1>文章标题</h1><div data-article-part="body"><p>正文段落</p></div></div></main>',
        () => {
          const result = extractAndRender(xRegressionUrl);
          check(
            result?.dom.querySelector("h1")?.textContent === "文章标题",
            "X JSON-LD 应优先采用文章节点的标题",
          );
        },
      );
    },
  );

  // X article ISO publishedAt stays raw in ReadingDocument but renders formatted in .x-pdf-meta.
  const isoPublished = "2026-10-13T23:33:53.000Z";
  withHeadTags("", [metaTag("property", "article:published_time", isoPublished)], () => {
    withMounted(
      '<main><div data-testid="twitterArticleReadView"><h1>带时间的长文</h1><div data-article-part="body"><p>正文段落</p></div></div></main>',
      () => {
        const result = extractAndRender(xRegressionUrl);
        check(
          result?.doc.publishedAt?.raw === isoPublished &&
            result.dom.querySelector(".x-pdf-meta")?.textContent ===
              new Date(isoPublished).toLocaleString(),
          "X 长文保留原始 ISO 发布时间并在元信息中格式化展示",
        );
      },
    );
  });

  // article:author URL is filtered uniformly across platforms (not just X).
  withHeadTags("", [metaTag("property", "article:author", "https://example.com/u/1")], () => {
    withMounted(
      '<h1 id="activity-name">微信标题</h1><a id="js_name">真实公众号</a><div id="js_content"><p>正文</p></div>',
      () => {
        const details = pageDetails(undefined, document, new URL("https://mp.weixin.qq.com/s/abc"));
        check(details.author === "真实公众号", "微信同样过滤 URL 形式的 article:author");
      },
    );
  });

  // X repost with trailing replies and image-only repost both resolve to the primary post.
  withMounted(
    `<main>
      <article>
        <article>
          <a href="https://x.com/orig/status/111">Dec 4</a>
          <div data-testid="tweetText">被转发的主帖正文</div>
        </article>
      </article>
      <article>
        <a href="https://x.com/reply/status/222">Dec 4</a>
        <div data-testid="tweetText">下方回复不能干扰主帖</div>
      </article>
    </main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/reposter/status/999"));
      check(
        result?.doc.kind === "post" &&
          result.dom.querySelector(".x-pdf-tweet-text")?.textContent === "被转发的主帖正文",
        "带回复的 X 转发页仍提取主帖正文",
      );
    },
  );

  withMounted(
    `<main>
      <article>
        <article>
          <a href="https://x.com/orig/status/111">Dec 4</a>
          <div data-testid="tweetPhoto"><img src="${PIXEL_DATA}" alt="转发图"></div>
        </article>
      </article>
    </main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/reposter/status/999"));
      check(
        result?.doc.kind === "post" && !!result.dom.querySelector('figure img[alt="转发图"]'),
        "纯图片 X 转发页仍可提取图片",
      );
    },
  );

  // A short stray sibling <section> must not trigger sectionGroup promotion.
  withMounted(
    `<main><div data-testid="twitterArticleReadView"><div>
      <h1>单章长文</h1>
      <section><p>甲章第一段足够长的正文内容。</p><p>甲章第二段足够长的正文内容。</p></section>
      <section class="bio"><p>关注我</p></section>
    </div></div></main>`,
    () => {
      const result = extractAndRender(xRegressionUrl);
      check(
        result?.dom.textContent?.includes("甲章第一段") &&
          !result.dom.textContent?.includes("关注我"),
        "X 长文兜底不会被同级短 section 块拉大范围",
      );
    },
  );

  // Inline links wrapping nested <div>s (e.g. X logged-in media links) must not leak <div>.
  const wrappedMedia = normalize(
    `<div><a href="https://example.com/media/1"><div><div><div><img src="${PIXEL_DATA}" alt="图"></div></div></div></a></div><div><strong><div>甲</div><div>乙</div></strong></div>`,
  );
  check(
    !wrappedMedia.querySelector("div") &&
      !!wrappedMedia.querySelector("figure > a > img") &&
      wrappedMedia.querySelector("strong")?.textContent === "甲 乙",
    "行内标签内嵌套的布局 div 会被压平，不残留到正文",
  );

  const linkedList = normalize(
    '<p>前文</p><a href="https://example.com/list"><div><ul><li>第一项</li><li>第二项</li></ul></div></a><p>后文</p>',
  );
  const listLink = linkedList.querySelector<HTMLAnchorElement>(":scope > a");
  check(
    listLink?.href === "https://example.com/list" &&
      Array.from(listLink.querySelectorAll(":scope > ul > li"), (item) => item.textContent).join(
        "|",
      ) === "第一项|第二项" &&
      !listLink.querySelector("div") &&
      listLink.previousElementSibling?.textContent === "前文" &&
      listLink.nextElementSibling?.textContent === "后文",
    "链接内列表保留链接与列表结构，同时移除布局 div",
  );

  withMounted(
    `<style>.inline-reference { display: inline-flex }</style>
      <main><article data-testid="twitterArticleReadView">
        <h1>测试长文</h1>
        <div data-testid="twitterArticleRichTextView">
          <div>作者（<div style="display:inline"><a href="https://example.com/author">@作者</a></div>） · <div class="inline-reference"><div><a href="https://example.com/original">查看原文</a></div></div></div>
          <div>正文开头，<div style="display:contents"><a href="https://example.com/model">Claude Opus 4.5</a></div>，接着写正文。</div>
        </div>
      </article></main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/i/articles/inline-references"));
      const paragraphs = Array.from(result?.dom.querySelectorAll(".x-pdf-body > p") ?? []);
      check(
        paragraphs.map((p) => p.textContent).join("|") ===
          "作者（@作者） · 查看原文|正文开头，Claude Opus 4.5，接着写正文。" &&
          paragraphs[0]?.querySelectorAll(":scope > a[href]").length === 2 &&
          paragraphs[1]?.querySelector<HTMLAnchorElement>(":scope > a")?.href ===
            "https://example.com/model",
        "X 长文的作者链接和正文链接保留在原段落中",
      );
    },
  );

  const inlineSection = normalize(
    '<div>前文<section style="display:inline-block"><span>行内标签</span></section>后文</div><section style="display:inline-block;width:100%"><section>卡片第一段</section><section>卡片第二段</section></section>',
  );
  const inlineFlex = normalize(
    '<div>前文<div style="display:inline-flex"><div><a href="https://example.com/a">甲</a></div><div><a href="https://example.com/b">乙</a></div></div>后文</div>' +
      '<section style="display:inline-flex;flex-direction:column"><div>卡片第一段</div><div>卡片第二段</div></section>',
  );
  check(
    Array.from(inlineFlex.querySelectorAll(":scope > p"), (p) => p.textContent).join("|") ===
      "前文甲 乙后文|卡片第一段|卡片第二段" &&
      inlineFlex.querySelectorAll("p:first-child > a[href]").length === 2,
    "横排 inline-flex 保留段内链接，纵排 inline-flex 保留独立段落",
  );
  check(
    Array.from(inlineSection.querySelectorAll(":scope > p"), (p) => p.textContent).join("|") ===
      "前文行内标签后文|卡片第一段|卡片第二段",
    "行内 section 保留在原段落内，多段 inline-block 卡片不误合并段落",
  );

  withMounted(
    `<main><article data-testid="tweet"><div data-testid="User-Name">译者</div>
      <article data-testid="twitterArticleReadView"><h1>译文</h1><div data-article-part="body">
        <p>译文开头</p><div role="link">
          <article><div data-testid="User-Name">原作者</div>
            <a href="https://x.com/original/status/123"><div><img src="${PIXEL_DATA}" alt="封面"></div><div>原文标题</div><div>原文摘要</div></a>
            <div data-testid="like">互动控件</div>
          </article>
        </div><p>译文继续</p>
      </div></article>
    </article></main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/author/status/456"));
      const card = result?.dom.querySelector<HTMLQuoteElement>(".x-pdf-quoted-post");
      check(
        result?.doc.author === "译者" &&
          card?.cite === "https://x.com/original/status/123" &&
          card.previousElementSibling?.textContent === "译文开头" &&
          card.nextElementSibling?.textContent === "译文继续" &&
          !!card.querySelector('a[href="https://x.com/original/status/123"] img') &&
          card.textContent.includes("原文摘要") &&
          !card.textContent.includes("互动控件"),
        "X 引用文章保持为带原帖链接的卡片，作者取主文",
      );
    },
  );

  withMounted(
    `<main><article><div data-testid="User-Name">Chris</div>
      <article data-testid="twitterArticleReadView"><h1>译文</h1><div data-article-part="body">
        <p>原文作者：<a href="https://x.com/original">@original</a></p>
        <div><div><div data-testid="User-Name"><div><b>原作者</b></div><div>@original</div></div>
          <a href="https://x.com/original/status/123"><p><time datetime="2026-08-09">Aug 9</time></p></a></div>
          <div><img src="${PIXEL_DATA}" alt="Article cover image">
            <div><strong>原文标题</strong></div><div>原文摘要</div>
          </div>
        </div>
        <p>译文继续</p>
      </div></article>
    </article></main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/author/status/456"));
      const card = result?.dom.querySelector<HTMLQuoteElement>(".x-pdf-quoted-post");
      const byline = card?.querySelector(".x-pdf-quoted-post-byline");
      check(
        result?.doc.author === "Chris" &&
          card?.cite === "https://x.com/original/status/123" &&
          Array.from(byline?.querySelectorAll(":scope > p") ?? [], (item) => item.textContent).join(
            "|",
          ) === "原作者|@original|Aug 9" &&
          !byline?.querySelector("p a") &&
          byline?.querySelectorAll("a").length === 1 &&
          byline?.querySelector<HTMLAnchorElement>(".x-pdf-quoted-post-source")?.href ===
            card.cite &&
          card.querySelector("img")?.alt === "Article cover image" &&
          card.textContent.includes("原文标题") &&
          card.textContent.includes("原文摘要") &&
          card.previousElementSibling?.textContent === "原文作者：@original" &&
          card.nextElementSibling?.textContent === "译文继续",
        "无卡片标记的 X 引用也保留封面、署名和摘要，文件作者取主文作者",
      );
    },
  );

  withMounted(
    `<main><article><div data-testid="User-Name">主作者</div>
      <article data-testid="twitterArticleReadView"><h1>中文界面译文</h1><div data-article-part="body">
        <p>导语</p>
        <div>
          <div>
            <div data-testid="User-Name"><div><b>原作者</b></div><div>@origin_cn</div></div>
            <span>·</span>
            <a href="https://x.com/origin_cn/status/321"><time datetime="2026-08-10">8月10日</time></a>
          </div>
          <div>
            <img src="${PIXEL_DATA}" alt="文章封面图片">
            <div><strong>中文界面原文标题</strong></div>
          </div>
        </div>
        <div>
          <div>
            <div data-testid="User-Name"><div><b>纯文作者</b></div><div>@text_only</div></div>
            <a href="https://x.com/text_only/status/654">8月11日</a>
          </div>
          <div>无封面的纯文字引用推文</div>
        </div>
        <div class="safe-section">
          <h2>正文小节</h2>
          <p><img src="${PIXEL_DATA}" alt="Article cover image">普通正文插图不应被误判为引用卡片</p>
        </div>
      </div></article>
    </article></main>`,
    () => {
      const result = extractAndRender(new URL("https://x.com/main/status/999"));
      const cards = Array.from(
        result?.dom.querySelectorAll<HTMLQuoteElement>(".x-pdf-quoted-post") ?? [],
      );
      check(
        result?.doc.author === "主作者" &&
          cards.length === 2 &&
          cards[0]?.cite === "https://x.com/origin_cn/status/321" &&
          cards[0].textContent.includes("中文界面原文标题") &&
          cards[1]?.cite === "https://x.com/text_only/status/654" &&
          cards[1].textContent.includes("无封面的纯文字引用推文") &&
          result.dom.querySelector(".x-pdf-body > h2")?.textContent === "正文小节" &&
          !cards.some((card) => card.textContent.includes("普通正文插图")),
        "无标记 X 引用识别不依赖英文 alt、支持纯文字引用且不会误包正文小节",
      );
    },
  );

  const markerlessQuoteHeader = `
    <div data-testid="User-Name">引用者</div>
    <a href="https://x.com/quoted/status/123">Aug 9</a>`;
  const markerlessQuotePage = (body: string) =>
    `<main><article data-testid="twitterArticleReadView">
      <h1>测试长文</h1><div data-article-part="body">${body}<p>正文结束</p></div>
    </article></main>`;

  withMounted(
    markerlessQuotePage(`
      <div><div>${markerlessQuoteHeader}</div><p>主文的下一段</p></div>
      <section><div>${markerlessQuoteHeader}</div><p>无标题的小节正文</p></section>`),
    () => {
      const result = extractAndRender(new URL("https://x.com/author/status/456"));
      const body = result?.dom.querySelector(".x-pdf-body");
      const paragraphs = Array.from(body?.querySelectorAll(":scope > p") ?? []);
      check(
        !!body &&
          !body.querySelector(".x-pdf-quoted-post") &&
          paragraphs.some((p) => p.textContent === "主文的下一段") &&
          paragraphs.some((p) => p.textContent === "无标题的小节正文") &&
          !!body.querySelector('a[href="https://x.com/quoted/status/123"]'),
        "无标记引用的署名和原帖链接不会把相邻主文段落归入卡片",
      );
    },
  );

  withMounted(
    markerlessQuotePage(`
      <div><div>${markerlessQuoteHeader}
        <span hidden>隐藏辅助标签</span>
        <span aria-hidden="true">无障碍隐藏标签</span>
        <span style="display:none"><span>隐藏子节点</span></span>
        <button>互动控件</button>
      </div><div>引用推文正文</div></div>`),
    () => {
      const result = extractAndRender(new URL("https://x.com/author/status/456"));
      const card = result?.dom.querySelector<HTMLQuoteElement>(".x-pdf-quoted-post");
      check(
        card?.cite === "https://x.com/quoted/status/123" &&
          card.textContent.includes("引用推文正文") &&
          !/隐藏|互动控件/.test(card.textContent) &&
          card.nextElementSibling?.textContent === "正文结束",
        "隐藏标签和互动按钮不会让无标记引用只框住署名栏",
      );
    },
  );

  // Logged-in X article nests <article data-testid="twitterArticleReadView"> inside an outer tweet <article>.
  withMounted(xLoggedInArticleFixture(), () => {
    const url = new URL("https://x.com/author/status/888");
    const result = extractAndRender(url);
    check(
      result?.doc.author === "登录态作者" &&
        result.doc.publishedAt?.raw === "2026-10-13T23:33:53.000Z" &&
        result.dom.querySelector(".x-pdf-meta")?.textContent ===
          new Date("2026-10-13T23:33:53.000Z").toLocaleString() &&
        result.dom.querySelector(".x-pdf-body")?.textContent?.includes("2024 年元旦") &&
        !result.dom.querySelector(".x-pdf-body div, figure div, h2 div") &&
        result.dom.querySelectorAll("figure > a > img").length === 2,
      "登录态 X 长文从外层 article 读取作者与发布时间，保留正文事件日期并移除图片外层 div",
    );
  });

  // 15. Architecture-level checks: pure JSON AST, asset map, post HTML header, fallback tier, exporters, CDN allowlist.
  withMounted(
    `<h1 id="activity-name">图文</h1><div id="js_content"><figure><img src="${PIXEL_DATA}" alt="插图"><blockquote><p>第一段引用</p><p>第二段引用</p></blockquote><figcaption>出处</figcaption></figure></div>`,
    () => {
      const result = extractAndRender(new URL("https://mp.weixin.qq.com/s/figure"));
      const figure = result?.dom.querySelector(".x-pdf-body > figure");
      check(
        figure?.firstElementChild?.tagName === "IMG" &&
          Array.from(figure.querySelectorAll(":scope > blockquote > p"), (p) => p.textContent).join(
            "|",
          ) === "第一段引用|第二段引用" &&
          figure.lastElementChild?.tagName === "FIGCAPTION" &&
          figure.lastElementChild.textContent === "出处" &&
          result?.doc.assets.length === 1,
        "图文导出保留图内图片、两段引用和图注",
      );
    },
  );

  const wrappedFigure = normalize(
    `<figure><div><img src="${PIXEL_DATA}" alt="内嵌图"></div><figcaption>说明</figcaption></figure>`,
  );
  check(
    !wrappedFigure.querySelector("figure figure") &&
      !!wrappedFigure.querySelector("figure > img") &&
      wrappedFigure.querySelector("figure > figcaption")?.textContent === "说明",
    "figure 内被 div 包裹的图片不会生成嵌套 figure",
  );

  withMounted(xLoggedInArticleFixture(), () => {
    const doc = extractReadingDocument(document, new URL("https://x.com/author/status/888"));
    const cloned = doc ? (JSON.parse(JSON.stringify(doc)) as ReadingDocument) : null;
    check(
      !!doc &&
        !!cloned &&
        doc.assets.length === 2 &&
        renderDocumentToDom(doc).outerHTML === renderDocumentToDom(cloned).outerHTML,
      "ReadingDocument 为纯数据 AST，可无损 JSON 往返并收集去重资产清单",
    );
    if (doc) {
      const remapped = renderDocumentToDom(doc, {
        assetUrlMap: new Map([[`${PIXEL_DATA}#cover`, `${PIXEL_DATA}#rewritten`]]),
      });
      check(
        remapped.querySelector("img")?.getAttribute("src") === `${PIXEL_DATA}#rewritten`,
        "renderDocumentToDom 支持按 assetUrlMap 改写导出图片地址",
      );
    }
  });

  withMounted(xTweetFixture(), () => {
    const postDoc = extractReadingDocument(document, new URL("https://x.com/tester/status/123"));
    if (postDoc) {
      const forHtml = renderDocumentToDom(postDoc, { includePostHeader: false });
      const forPdf = renderDocumentToDom(postDoc, { includePostHeader: true });
      check(
        !forHtml.querySelector("h1, .x-pdf-meta") &&
          !!forPdf.querySelector("h1") &&
          !!forPdf.querySelector(".x-pdf-meta"),
        "post 类型文档在 HTML 导出省略页头、PDF 导出保留页头",
      );
    }
  });

  const fallbackAdapter: SiteAdapter = {
    meta: {
      id: "generic",
      pageHosts: [],
      matches: [],
      hostPermissions: [],
      allowedCdnHosts: [],
      fabBottomPx: 32,
    },
    tier: "fallback",
    match: () => true,
    extract: () => null,
  };
  const withFallback = [...SITE_ADAPTERS, fallbackAdapter];
  check(
    matchAdapter(withFallback, new URL("https://x.com/u/status/1"))?.meta.id === "x" &&
      matchAdapter(withFallback, new URL("https://blog.example.com/post"))?.meta.id === "generic",
    "站点适配器按 tier 优先匹配定点站点，再回退到 fallback 适配器",
  );

  check(
    EXPORTERS.length === 3 &&
      getExporter("html")?.id === "html" &&
      getExporter("pdf-paper")?.id === "pdf-paper" &&
      getExporter("pdf-long")?.id === "pdf-long" &&
      getExporter("unknown") === undefined &&
      typeof createStandaloneHtml === "function",
    "导出器注册表提供 html / pdf-paper / pdf-long 并拒绝未知导出器",
  );

  check(
    canProxyImage("www.bilibili.com", "https://i0.hdslb.com/bfs/new_dyn/test.png") &&
      canProxyImage("mp.weixin.qq.com", "https://mmbiz.qpic.cn/test.png") &&
      !canProxyImage("www.bilibili.com", "https://hdslb.com.evil.test/test.png") &&
      !canProxyImage("www.bilibili.com", "http://i0.hdslb.com/test.png") &&
      !canProxyImage("x.com", "https://i0.hdslb.com/test.png") &&
      !canProxyImage("www.bilibili.com", "https://mmbiz.qpic.cn/test.png"),
    "跨域图片下载只允许对应站点的 HTTPS CDN，拒绝伪造域名及跨站调用",
  );

  if (failed.length) throw new Error(failed.join("\n"));
  document.querySelector("#results")!.textContent = `PASS (${passed.length})\n${passed.join("\n")}`;
  document.documentElement.dataset.testState = "passed";
} catch (error) {
  document.querySelector("#results")!.textContent =
    `FAIL (${failed.length} failed, ${passed.length} passed)\n${String(error)}`;
  document.documentElement.dataset.testState = "failed";
  throw error;
}
