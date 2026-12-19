import { appendReadingContent, type ContentOptions } from "../entrypoints/content/normalize";
import { readingCss } from "../entrypoints/content/typography";
import {
  extractContent,
  extractDocument,
  isSupportedPage,
  pageDetails,
  renderDocument,
} from "../entrypoints/content/extract";
import { imageMessageType } from "../utils/image-source";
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
  const result = document.createElement("div");
  appendReadingContent(source, result, options);
  source.remove();
  return result;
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
    const wechat = extractContent(document, wechatUrl);
    check(
      wechat?.dataset.contentKind === "wechat" &&
        wechat.dataset.documentTitle === "微信测试文章" &&
        wechat.dataset.documentAuthor === "张三" &&
        wechat.querySelector("h1")?.textContent === "微信测试文章" &&
        wechat.querySelector(".x-pdf-meta")?.textContent === "张三 · 2026-12-01 09:00",
      "微信文章提取标题、去重元信息与 dataset 字段",
    );
    check(
      wechat?.querySelectorAll("img").length === 1 &&
        wechat.querySelector("figure > img")?.getAttribute("src") === `${PIXEL_DATA}#wechat-real` &&
        wechat.textContent?.includes("[微笑]") &&
        wechat.textContent?.includes("[愉快]"),
      "微信表情图转为文本，仅懒加载正文图进入 figure",
    );
    check(
      !wechat?.textContent?.includes("隐藏占位") &&
        !wechat?.textContent?.includes("防采集文字") &&
        wechat?.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === wechatUrl.href,
      "微信跳过隐藏节点并保留原文查询参数",
    );
    container.querySelector("#js_content")!.replaceChildren();
    check(extractContent(document, wechatUrl) === null, "微信正文未加载时拒绝导出");
  });

  // 8. Bilibili adapter fixture.
  withMounted(bilibiliOpusFixture(), (container) => {
    const biliUrl = new URL("https://www.bilibili.com/opus/1275777317582405632?spm_id_from=test");
    const bili = extractContent(document, biliUrl);
    check(
      bili?.dataset.contentKind === "bilibili" &&
        bili.querySelector("h1")?.textContent === "B 站文章标题" &&
        bili.querySelector(".x-pdf-meta")?.textContent ===
          "文章作者 · 编辑于 2026年11月29日 12:42" &&
        bili.querySelector(".x-pdf-body strong")?.textContent === "强调" &&
        bili.querySelector("h2")?.textContent === "小节" &&
        bili.textContent?.includes("[doge]") &&
        bili.textContent?.includes("最后一段"),
      "B 站文章保留标题、作者、时间、正文及表情文本",
    );
    check(
      bili?.querySelectorAll("img").length === 1 &&
        bili.querySelector("figure img")?.getAttribute("src") === PIXEL_DATA &&
        !bili.textContent?.includes("分享投币控件") &&
        !bili.textContent?.includes("评论不能导出") &&
        bili.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href ===
          "https://www.bilibili.com/opus/1275777317582405632",
      "B 站排除封面、评论与控件，并剥离原文链接查询参数",
    );
    container.querySelector(".opus-module-content")!.replaceChildren();
    check(extractContent(document, biliUrl) === null, "B 站正文未加载时拒绝导出");
  });

  // 9. X tweet and long article fixtures.
  withMounted(xTweetFixture(), () => {
    const tweetUrl = new URL("https://x.com/tester/status/123?s=20");
    const post = extractContent(document, tweetUrl);
    check(
      post?.dataset.contentKind === "tweet" &&
        post.dataset.documentAuthor === "作者甲" &&
        !!post.querySelector(".x-pdf-tweet-text strong") &&
        post.textContent?.includes("😀") &&
        post.querySelectorAll("img").length === 1 &&
        post.querySelector("figure img")?.getAttribute("src") === `${PIXEL_DATA}#photo-1` &&
        !post.textContent?.includes("回复不能导出") &&
        !post.textContent?.includes("99") &&
        !post.textContent?.includes("转发") &&
        post.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href ===
          "https://x.com/tester/status/123",
      "X 推文提取保留强调与表情、跳过头像和互动控件并排除回复",
    );
  });

  withMounted(xArticleFixture(), () => {
    const articleUrl = new URL("https://x.com/i/articles/999");
    const article = extractContent(document, articleUrl);
    check(
      article?.dataset.contentKind === "article" &&
        article.querySelectorAll("h1").length === 1 &&
        article.querySelector("h1")?.textContent === "文章标题" &&
        article.querySelector(".x-pdf-body h2")?.textContent === "小节 子标题" &&
        !article.querySelector("h2 div, h2 p") &&
        !article.querySelector(".x-pdf-meta") &&
        !article.textContent?.includes("收藏控件") &&
        article.querySelector("img")?.getAttribute("src") === `${PIXEL_DATA}#cover`,
      "X 长文保留封面与正文容器、标题不重复且压平小节嵌套",
    );
  });

  // 10. Task 2: findArticleProse scoring fallback.
  withMounted(xArticleFallbackProseFixture(), () => {
    const fallback = extractContent(document, new URL("https://x.com/i/articles/fallback"));
    check(
      fallback?.querySelector("h1")?.textContent === "兜底长文标题" &&
        fallback.textContent?.includes("第一段足够长的正文内容") &&
        fallback.textContent?.includes("第二段足够长的正文内容") &&
        !fallback.textContent?.includes("评论内容") &&
        !fallback.textContent?.includes("短推荐") &&
        !fallback.textContent?.includes("推荐阅读链接"),
      "findArticleProse 按长度与密度命中正文并排除评论与杂项段落",
    );
  });

  withMounted(xArticleLinkOnlyFallbackFixture(), () => {
    const linkOnly = extractContent(document, new URL("https://x.com/i/articles/links"));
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
        const result = extractContent(document, new URL(realWechatUrl));
        check(
          result?.dataset.contentKind === "wechat" &&
            result.querySelector("h1")?.textContent === realWechatTitle &&
            result.dataset.documentAuthor === "刘勿锋" &&
            result.querySelector(".x-pdf-body h2")?.textContent === "一 在答案之前" &&
            result.querySelector(".x-pdf-body p")?.textContent?.trim() === "有一个问题，" &&
            result.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realWechatUrl,
          "真实微信页面保留公众号、正文和小节标题",
        );
      });
    });
  }

  if (realBilibiliHtml) {
    const realBilibiliUrl = "https://www.bilibili.com/opus/907932915033178114";
    withMounted(realBilibiliHtml, () => {
      const result = extractContent(document, new URL(realBilibiliUrl));
      check(
        result?.dataset.contentKind === "bilibili" &&
          result.querySelector("h1")?.textContent === "哔哩哔哩平台发布专栏内容操作手册" &&
          result.dataset.documentAuthor === "bili_40037357583" &&
          result.querySelector(".x-pdf-meta")?.textContent?.includes("2024年03月12日 16:43") &&
          result
            .querySelector(".x-pdf-body h2 strong")
            ?.textContent?.includes("通过浏览器进入哔哩哔哩平台") &&
          result.querySelector(".x-pdf-body p")?.textContent?.trim() === "首先，打开浏览器" &&
          result.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realBilibiliUrl,
        "真实 B 站专栏保留作者、发布时间、强调和正文",
      );
    });
  }

  if (realXHtml) {
    const realXUrl = "https://x.com/NASA/status/1592772202289430528";
    withHeadTags("", [metaTag("property", "og:title", "NASA (@NASA) on X")], () => {
      withMounted(realXHtml, () => {
        const result = extractContent(document, new URL(realXUrl));
        const tweet = result?.querySelector(".x-pdf-tweet-text");
        check(
          result?.dataset.contentKind === "tweet" &&
            result.dataset.documentAuthor === "NASA" &&
            result.querySelector(".x-pdf-meta")?.textContent === "2:50 PM · Nov 16, 2022" &&
            tweet?.textContent?.includes("We are going.\n\n") &&
            tweet.querySelector<HTMLAnchorElement>('a[href="https://x.com/NASA_SLS"]')
              ?.textContent === "@NASA_SLS" &&
            result.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realXUrl,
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
          const extracted = extractDocument(document, new URL(url));
          const result = extracted && renderDocument(extracted);
          check(result?.dataset.contentKind === expected.kind, url + " 文档类型");
          if (!result) return;
          const body = result.querySelector(".x-pdf-body, .x-pdf-tweet-text");
          const text = body?.textContent?.replace(/\s|\u200b|\u200c|\u200d|\ufeff/gu, "") ?? "";
          const images = Array.from(body?.querySelectorAll("img") ?? [], (image) => image.src);
          check(
            !!expected.text && text === expected.text,
            url + " 全文不一致，预期 " + expected.text.length + "，实际 " + text.length,
          );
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
            check(!!result.dataset.documentTitle, url + " 推文标题");
          } else {
            check(result.querySelector("h1")?.textContent === expected.title, url + " 标题");
          }
          if (expected.author) {
            check(
              result.dataset.documentAuthor === expected.author,
              url + " 作者应为 " + expected.author + "，实际为 " + result.dataset.documentAuthor,
            );
          }
          const published = extracted?.publishedAt;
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
      const result = extractContent(document, realXRepostUrl);
      check(
        result?.dataset.contentKind === "tweet" &&
          result.querySelector(".x-pdf-tweet-text")?.textContent?.includes("After today’s flyby") &&
          !result
            .querySelector(".x-pdf-tweet-text")
            ?.textContent?.includes("Europa Clipper is now") &&
          result.querySelector<HTMLAnchorElement>(".x-pdf-source a")?.href === realXRepostUrl.href,
        "真实 X 转发链接应提取主帖正文并保留转发地址",
      );
    });
  }

  withMounted(wechatEmojiPlaceholderFixture(), () => {
    const result = extractContent(document, new URL("https://mp.weixin.qq.com/s/emoji-regression"));
    const body = result?.querySelector(".x-pdf-body")?.textContent;
    check(
      body?.includes("保留正文内容。") && !body.includes("Image") && !body.includes("图片"),
      "微信表情图的通用占位文字不应进入正文",
    );
  });

  withHeadTags("", [metaTag("property", "og:title", "图文帖标题")], () => {
    withMounted(wechatImagePostFixture(), () => {
      const result = extractContent(
        document,
        new URL("https://mp.weixin.qq.com/s/image-post-regression"),
      );
      const body = result?.querySelector(".x-pdf-body")?.textContent;
      check(
        result?.querySelector("h1")?.textContent === "图文帖标题" &&
          result.querySelector(".x-pdf-meta")?.textContent?.includes("2026-12-01") &&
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
      const result = extractContent(document, xRegressionUrl);
      const paragraphs = Array.from(result?.querySelectorAll(".x-pdf-body p") ?? [], (p) =>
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
      const result = extractContent(document, new URL("https://mp.weixin.qq.com/s/regression"));
      check(result === null, "微信正文完全隐藏时应拒绝生成空文档");
    },
  );

  withMounted(
    `<main><article><div data-testid="tweetPhoto"><img src="${PIXEL_DATA}" alt="正文图片"></div></article></main>`,
    () => {
      const result = extractContent(document, new URL("https://x.com/tester/status/123"));
      check(
        result?.dataset.contentKind === "tweet" &&
          !!result.querySelector('figure img[alt="正文图片"]'),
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
          const result = extractContent(document, xRegressionUrl);
          check(
            result?.querySelector("h1")?.textContent === "文章标题",
            "X JSON-LD 应优先采用文章节点的标题",
          );
        },
      );
    },
  );

  // X article ISO publishedAt stays raw in ExtractedDocument but renders formatted in .x-pdf-meta.
  const isoPublished = "2026-10-13T23:33:53.000Z";
  withHeadTags("", [metaTag("property", "article:published_time", isoPublished)], () => {
    withMounted(
      '<main><div data-testid="twitterArticleReadView"><h1>带时间的长文</h1><div data-article-part="body"><p>正文段落</p></div></div></main>',
      () => {
        const extracted = extractDocument(document, xRegressionUrl);
        const rendered = extracted && renderDocument(extracted);
        check(
          extracted?.publishedAt === isoPublished &&
            rendered?.querySelector(".x-pdf-meta")?.textContent ===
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
      const result = extractContent(document, new URL("https://x.com/reposter/status/999"));
      check(
        result?.dataset.contentKind === "tweet" &&
          result.querySelector(".x-pdf-tweet-text")?.textContent === "被转发的主帖正文",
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
      const result = extractContent(document, new URL("https://x.com/reposter/status/999"));
      check(
        result?.dataset.contentKind === "tweet" &&
          !!result.querySelector('figure img[alt="转发图"]'),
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
      const result = extractContent(document, xRegressionUrl);
      check(
        result?.textContent?.includes("甲章第一段") && !result.textContent?.includes("关注我"),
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

  // Logged-in X article nests <article data-testid="twitterArticleReadView"> inside an outer tweet <article>.
  withMounted(xLoggedInArticleFixture(), () => {
    const url = new URL("https://x.com/author/status/888");
    const extracted = extractDocument(document, url);
    const rendered = extracted && renderDocument(extracted);
    check(
      extracted?.author === "登录态作者" &&
        extracted.publishedAt === "2026-10-13T23:33:53.000Z" &&
        rendered?.querySelector(".x-pdf-meta")?.textContent ===
          new Date("2026-10-13T23:33:53.000Z").toLocaleString() &&
        rendered.querySelector(".x-pdf-body")?.textContent?.includes("2024 年元旦") &&
        !rendered.querySelector(".x-pdf-body div, figure div, h2 div") &&
        rendered.querySelectorAll("figure > a > img").length === 2,
      "登录态 X 长文从外层 article 读取作者与发布时间，保留正文事件日期并移除图片外层 div",
    );
  });

  // 15. Image CDN allowlist check.
  check(
    imageMessageType("www.bilibili.com", "https://i0.hdslb.com/bfs/new_dyn/test.png") ===
      "x-pdf:bilibili-image" &&
      imageMessageType("mp.weixin.qq.com", "https://mmbiz.qpic.cn/test.png") ===
        "x-pdf:wechat-image" &&
      imageMessageType("www.bilibili.com", "https://hdslb.com.evil.test/test.png") === null &&
      imageMessageType("www.bilibili.com", "http://i0.hdslb.com/test.png") === null &&
      imageMessageType("x.com", "https://i0.hdslb.com/test.png") === null &&
      imageMessageType("www.bilibili.com", "https://mmbiz.qpic.cn/test.png") === null,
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
