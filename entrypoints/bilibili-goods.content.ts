import { BILIBILI_GOODS_LINK_EVENT, copyBilibiliGoodsLink } from "../sites/bilibili-goods-link";
import { BILIBILI_META } from "../sites/meta";

export default defineContentScript({
  matches: [...BILIBILI_META.matches],
  world: "MAIN",
  main() {
    document.addEventListener(BILIBILI_GOODS_LINK_EVENT, copyBilibiliGoodsLink, true);
  },
});
