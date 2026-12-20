export const BILIBILI_GOODS_LINK_EVENT = "yuecun:bilibili-goods-link";
export const BILIBILI_GOODS_LINK_RESPONSE_ATTR = "data-yuecun-goods-href-response";
// Existing offline snapshots store the product address under this attribute.
export const BILIBILI_GOODS_SNAPSHOT_ATTR = "data-yuecun-goods-href";

export function copyBilibiliGoodsLink(event: Event): void {
  if (!(event.target instanceof HTMLElement)) return;
  const card = event.target;
  if (!card.matches(".bili-dyn-card-goods")) return;

  // Vue's live component is only accessible in the page's JavaScript world.
  const { __vue__: view } = card as HTMLElement & {
    __vue__?: { $props?: { data?: { items?: { name?: string; jump_url?: string }[] } } };
  };
  const item = card.querySelector(".bili-dyn-card-goods__one");
  const title = item?.querySelector(".bili-dyn-card-goods__one__detail__name")?.textContent?.trim();
  const items = view?.$props?.data?.items;
  if (!item || !view) return;
  item.removeAttribute(BILIBILI_GOODS_LINK_RESPONSE_ATTR);
  if (!title || !Array.isArray(items) || items.length !== 1) return;
  const data = items[0];
  if (data?.name === title && typeof data.jump_url === "string") {
    item.setAttribute(BILIBILI_GOODS_LINK_RESPONSE_ATTR, data.jump_url);
  }
}
