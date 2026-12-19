export const PIXEL_DATA =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export function wechatArticleFixture(): string {
  return `
    <div id="img-content">
      <h1 id="activity-name">微信测试文章</h1>
      <div id="meta_content">
        <span id="js_author_name">张三</span>
        <a id="js_name">张三</a>
        <em id="publish_time">2026-12-01 09:00</em>
      </div>
      <div id="js_content">
        <section><p>第一段正文<img src="${PIXEL_DATA}#https://res.wx.qq.com/t/wx_fed/we-emoji/res/v1.3.10/assets/Expression/1.png" alt="[微笑]"></p></section>
        <section><p>表情类<img class="qqface_img" src="${PIXEL_DATA}#face" alt="[愉快]"></p></section>
        <p style="display:none">隐藏占位不可见</p>
        <p style="visibility:hidden">防采集文字不可见</p>
        <section><img src="${PIXEL_DATA}#placeholder" data-src="${PIXEL_DATA}#wechat-real"></section>
      </div>
    </div>
  `;
}

export function wechatEmojiPlaceholderFixture(): string {
  return `
    <div id="img-content">
      <h1 id="activity-name">微信表情占位测试</h1>
      <div id="js_content">
        <p>
          保留正文内容。
          <img alt="Image" data-src="${PIXEL_DATA}#https://res.wx.qq.com/t/wx_fed/we-emoji/res/v1.3.10/assets/1.png">
          <img alt="图片" class="qqface_img" src="${PIXEL_DATA}#face">
        </p>
      </div>
    </div>
  `;
}

export function wechatImagePostFixture(): string {
  return `
    <div id="js_content">
      <div id="js_image_content" class="image_content">
        <h1 class="rich_media_title">图文帖标题</h1>
        <p id="js_image_desc" class="share_notice">图文帖正文内容。</p>
        <div class="rich_media_meta_list">
          <span id="publish_time">2026-12-01</span>
        </div>
      </div>
    </div>
  `;
}

export function bilibiliOpusFixture(): string {
  return `
    <div class="bili-opus-view">
      <div class="opus-module-top"><img src="${PIXEL_DATA}#cover"></div>
      <div class="opus-module-title__text">B 站文章标题</div>
      <div class="opus-module-author__name">文章作者</div>
      <div class="opus-module-author__pub__text">编辑于 2026年11月29日 12:42</div>
      <div class="opus-module-content opus-paragraph-children">
        <p>第一段<strong>强调</strong><img src="${PIXEL_DATA}#https://i0.hdslb.com/bfs/emote/doge.png" alt="[doge]"></p>
        <h2>小节</h2>
        <p>最后一段</p>
        <div class="opus-para-pic">
          <div class="opus-pic-view">
            <img src="${PIXEL_DATA}#placeholder" data-src="${PIXEL_DATA}">
          </div>
        </div>
      </div>
      <div class="opus-module-bottom">分享投币控件</div>
      <div class="comments">评论不能导出</div>
    </div>
  `;
}

export function xTweetFixture(): string {
  return `
    <main>
      <article>
        <div data-post-avatar><img src="${PIXEL_DATA}#https://pbs.twimg.com/profile_images/1/a.png" alt="avatar"></div>
        <a href="/tester/status/123"><time datetime="2026-12-01T08:30:00.000Z">2026年12月1日</time></a>
        <div data-testid="User-Name"><span>作者甲</span><br><span>@tester</span></div>
        <div data-testid="tweetText">正文<strong>强调</strong><img src="${PIXEL_DATA}#https://abs-0.twimg.com/emoji/v2/svg/1f600.svg" alt="😀">\n第二行</div>
        <div data-testid="tweetPhoto"><img src="${PIXEL_DATA}#photo-1" alt="配图"></div>
        <div data-testid="like">99</div>
        <div data-engagement-action>转发</div>
      </article>
      <article>
        <a href="/tester/status/456">日期</a>
        <div data-testid="tweetText">回复不能导出</div>
      </article>
    </main>
  `;
}

export function xArticleFixture(): string {
  return `
    <main>
      <div data-testid="twitterArticleReadView">
        <div data-testid="User-Name"><span>长文作者</span><br><span>@writer</span></div>
        <div data-article-part="cover"><img src="${PIXEL_DATA}#cover" alt="封面"></div>
        <div data-testid="twitterArticleRichTextView">
          <h1>文章标题</h1>
          <section><p>文章正文</p></section>
          <h2><div>小节<div>子标题</div></div></h2>
          <div data-testid="bookmark">收藏控件</div>
        </div>
      </div>
    </main>
  `;
}

export function xArticleFallbackProseFixture(): string {
  return `
    <main>
      <div data-testid="twitterArticleReadView">
        <div class="outer-shell">
          <h1>兜底长文标题</h1>
          <div class="prose-candidate">
            <p>这是第一段足够长的正文内容，用于验证在缺少显式正文标记时仍然能够准确命中核心文章容器。</p>
            <p>这是第二段足够长的正文内容，避免混入页面底部的评论区域或者未标记的推荐短段落。</p>
          </div>
          <div class="misc-note">
            <p>短推荐</p>
          </div>
          <div class="comments">
            <p>这是一条很长很长很长很长很长很长很长很长很长的评论内容，不应该被误识别为正文或拉大公共祖先。</p>
            <p>这是另一条很长很长很长很长很长很长很长很长很长的评论内容，应该被直接排除在打分之外。</p>
          </div>
          <div class="recommended-list">
            <p><a href="https://example.com/1">推荐阅读链接一</a></p>
            <p><a href="https://example.com/2">推荐阅读链接二</a></p>
          </div>
        </div>
      </div>
    </main>
  `;
}

export function xArticleLinkOnlyFallbackFixture(): string {
  return `
    <main>
      <div data-testid="twitterArticleReadView">
        <div class="link-wall">
          <p><a href="https://example.com/1">纯链接条目一</a></p>
          <p><a href="https://example.com/2">纯链接条目二</a></p>
        </div>
      </div>
    </main>
  `;
}

export function xLoggedInArticleFixture(): string {
  return `
    <main>
      <article data-testid="tweet">
        <div data-testid="User-Name"><span>登录态作者</span><br><span>@author</span></div>
        <article data-testid="twitterArticleReadView">
          <a href="https://x.com/author/article/888/media/1">
            <div><div data-testid="tweetPhoto"><div><img src="${PIXEL_DATA}#cover" alt="封面"></div></div></div>
          </a>
          <div data-testid="twitter-article-title">登录态长文标题</div>
          <div data-testid="twitterArticleRichTextView">
            <div class="longform-unstyled"><span>第一段正文。</span></div>
            <a href="https://x.com/author/article/888/media/2">
              <div><div data-testid="tweetPhoto"><div><img src="${PIXEL_DATA}#body-img" alt="配图"></div></div></div>
            </a>
            <h2><div>小节标题</div></h2>
            <p>文中事件发生在 <time datetime="2024-01-01T00:00:00.000Z">2024 年元旦</time>。</p>
            <article><time datetime="2020-01-01T00:00:00.000Z">引用帖时间</time></article>
          </div>
        </article>
        <a href="https://x.com/author/status/888"><time datetime="2026-10-13T23:33:53.000Z">Oct 14, 2026</time></a>
      </article>
    </main>
  `;
}
