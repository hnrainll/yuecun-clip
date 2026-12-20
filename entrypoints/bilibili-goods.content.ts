import { BILIBILI_GOODS_LINK_EVENT, copyBilibiliGoodsLink } from "../sites/bilibili-goods-link";

export default defineContentScript({
  matches: ["https://www.bilibili.com/opus/*"],
  world: "MAIN",
  main() {
    document.addEventListener(BILIBILI_GOODS_LINK_EVENT, copyBilibiliGoodsLink, true);
  },
});
