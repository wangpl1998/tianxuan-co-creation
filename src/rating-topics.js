// Categories denote mentions in a shopping question, including exclusions like “不要太甜”.
// A turn can mention several topics, but can contribute at most once to each topic.
const themes = [
  ["预算价格", /预算|便宜|实惠|价格|性价比|价位|别太贵|不太贵|别太高|贵一点|块钱|[\d一二两三四五六七八九十百千]+\s*(?:元|块|以内|左右)/],
  ["送礼", /送礼|送人|送给|送(?:朋友|同事|长辈|亲戚|客户|老师|家人|爸妈)|礼物|伴手礼|拜访|走亲戚|礼品/],
  ["礼盒", /礼盒|礼篮|礼包|礼袋/],
  ["宿舍", /宿舍|室友|寝室/],
  ["办公", /办公室|同事|加班|工位|上班/],
  ["聚会分享", /聚会|聚餐|分享|分着吃|一起吃|多人|每人分|几个人吃/],
  ["家庭", /家里|家人|家庭|长辈|老人|爸妈|父母|小孩|孩子|儿童/],
  ["零食", /零食|小吃|小食/],
  ["甜品", /甜品|甜点|蛋糕|泡芙|冰淇淋|冰激凌|巧克力|可丽饼|可可/],
  ["坚果", /坚果|开心果|腰果|核桃|巴旦木/],
  ["果干", /果干|水果干|苹果干|芒果干|葡萄干|冻干/],
  ["酒饮", /红酒|白酒|葡萄酒|果酒|起泡酒|气泡酒|啤酒|酒水|饮料|饮品|茶包/],
  ["速食", /速食|方便面|泡面|即食|方便食品/],
  ["口味", /口味|甜口|咸口|清淡|不辣|太辣|吃辣|太甜|甜度|辣度|微辣|酸甜|不要辣/],
  ["包装份量", /包装|分量|份量|规格|量大|整箱|独立装|独立小包|大包装/],
  ["扫码下单", /扫码|二维码|小程序|下单/]
];

export const RATING_TOPIC_LABELS = Object.freeze(themes.map(([label]) => label));

export function classifyRatingTopics(text) {
  if (typeof text !== "string") return [];
  return themes.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
}
