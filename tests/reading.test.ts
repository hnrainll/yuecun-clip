import { appendReadingContent, type ContentOptions } from "../entrypoints/content/normalize";
import { readingCss } from "../entrypoints/content/typography";
import {
  extractBilibiliContent,
  extractContent,
  isSupportedPage,
} from "../entrypoints/content/extract";
import { imageMessageType } from "../utils/image-source";

const passed: string[] = [];
function check(condition: unknown, name: string): void {
  if (!condition) throw new Error(name);
  passed.push(name);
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

try {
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

  const data = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const image = normalize(
    `<section><img src="${data}#placeholder" data-src="${data}" onerror="this.dataset.failed='1'"></section>`,
    { preferLazyImages: true },
  );
  check(
    image.querySelector("figure > img")?.getAttribute("src") === data,
    "懒加载图片使用真实资源并生成图片块",
  );
  const safe = normalize(
    '<p onclick="alert(1)">正文<script>alert(1)</script><a href="javascript:alert(1)">链接</a></p><iframe src="https://example.com"></iframe>',
  );
  check(
    !safe.querySelector("script, iframe, [onclick], a[href]"),
    "源脚本、事件与危险链接不进入阅读文档",
  );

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

  // X adapter contract: only the focused post, with the same semantic normalizer.
  const previousUrl = location.href;
  history.replaceState(null, "", "/tester/status/123");
  const main = document.createElement("main");
  main.innerHTML =
    '<article><a href="/tester/status/123">日期</a><div data-testid="User-Name">作者</div><div data-testid="tweetText">正文<strong>强调</strong>\n第二行</div></article><article><a href="/tester/status/456">日期</a><div data-testid="tweetText">回复不能导出</div></article>';
  document.body.append(main);
  const post = extractContent();
  check(
    !!post?.querySelector(".x-pdf-tweet-text strong") &&
      !post.textContent?.includes("回复不能导出"),
    "X 推文提取保留强调且排除回复",
  );
  main.innerHTML =
    '<div data-testid="twitterArticleReadView"><div data-testid="twitterArticleRichTextView"><h1>文章标题</h1><section><p>文章正文</p></section><h2>小节</h2></div></div>';
  const article = extractContent();
  check(
    article?.querySelectorAll("h1").length === 1 &&
      article.querySelector("h1")?.textContent === "文章标题" &&
      article.querySelector("h2")?.textContent === "小节",
    "X 文章正文内的标题只提取一次，保留小节层级",
  );
  main.remove();
  history.replaceState(null, "", previousUrl);

  check(
    isSupportedPage(
      new URL("https://www.bilibili.com/opus/1275777317582405632?spm_id_from=test"),
    ) &&
      !isSupportedPage(new URL("https://www.bilibili.com/opus/")) &&
      !isSupportedPage(new URL("https://www.bilibili.com/opus/123/comments")) &&
      !isSupportedPage(new URL("https://www.bilibili.com/video/BV123")),
    "B 站仅在 opus 文章详情页启用导出",
  );
  const opus = document.createElement("div");
  opus.className = "bili-opus-view";
  opus.innerHTML = `<div class="opus-module-top"><img src="${data}#cover"></div>
    <div class="opus-module-title__text">B 站文章标题</div>
    <div class="opus-module-author__name">文章作者</div>
    <div class="opus-module-author__pub__text">编辑于 2026年11月29日 12:42</div>
    <div class="opus-module-content opus-paragraph-children">
      <p>第一段<strong>强调</strong></p><h2>小节</h2><p>最后一段</p>
      <div class="opus-para-pic"><div class="opus-pic-view"><img src="${data}#placeholder" data-src="${data}"></div></div>
    </div><div class="opus-module-bottom">分享投币控件</div>
    <div class="comments">评论不能导出</div>`;
  document.body.append(opus);
  const bili = extractBilibiliContent();
  check(
    bili?.querySelector("h1")?.textContent === "B 站文章标题" &&
      bili.querySelector(".x-pdf-meta")?.textContent === "文章作者 · 编辑于 2026年11月29日 12:42" &&
      bili.querySelector(".x-pdf-body strong")?.textContent === "强调" &&
      bili.querySelector("h2")?.textContent === "小节" &&
      bili.textContent?.includes("最后一段"),
    "B 站文章保留标题、作者、时间、完整正文及小节",
  );
  check(
    bili?.querySelectorAll("img").length === 1 &&
      bili.querySelector("figure img")?.getAttribute("src") === data &&
      !bili.textContent?.includes("分享投币控件") &&
      !bili.textContent?.includes("评论不能导出"),
    "B 站只提取正文及懒加载图片，排除封面、评论和页面控件",
  );
  opus.querySelector(".opus-module-content")!.replaceChildren();
  check(extractBilibiliContent() === null, "B 站正文未加载时拒绝导出");
  opus.remove();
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

  document.querySelector("#results")!.textContent = `PASS (${passed.length})\n${passed.join("\n")}`;
  document.documentElement.dataset.testState = "passed";
} catch (error) {
  document.querySelector("#results")!.textContent =
    `FAIL after ${passed.length} checks\n${String(error)}`;
  document.documentElement.dataset.testState = "failed";
  throw error;
}
