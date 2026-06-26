// generators/economy/src/occupations.mjs
// 职业 → 货物模板的确定性库（Phase 3 / WX-ECON-REQ-003）。zh/en 双语，价格区间量化。
// 由角色 role/name/tags 关键词匹配职业；无匹配回退"货郎"。LLM 永不产坐标/价格真值（此处为确定性兜底库）。

/**
 * @typedef {{ id:string, nameZh:string, nameEn:string, kind:'consumable'|'tool'|'treasure'|'key', priceLo:number, priceHi:number }} GoodTemplate
 * @typedef {{ key:string, occupationZh:string, occupationEn:string, match:string[], goods:GoodTemplate[] }} OccupationProfile
 */

/** @type {OccupationProfile[]} */
export const OCCUPATIONS = [
  {
    key: "merchant",
    occupationZh: "绸缎商贾",
    occupationEn: "silk merchant",
    match: ["商", "贾", "掌柜", "货郎", "merchant", "trader", "shop"],
    goods: [
      { id: "silk", nameZh: "蜀地细绸", nameEn: "fine silk", kind: "treasure", priceLo: 18, priceHi: 34 },
      { id: "tea-cake", nameZh: "团茶饼", nameEn: "tea cake", kind: "consumable", priceLo: 6, priceHi: 14 },
      { id: "porcelain", nameZh: "青瓷碗", nameEn: "celadon bowl", kind: "tool", priceLo: 8, priceHi: 18 },
      { id: "spice", nameZh: "南海香料", nameEn: "spice pouch", kind: "consumable", priceLo: 5, priceHi: 12 },
    ],
  },
  {
    key: "foodseller",
    occupationZh: "食肆小贩",
    occupationEn: "food vendor",
    match: ["酒", "食", "厨", "茶", "摊", "饼", "面", "饭", "food", "cook", "tavern", "inn", "客栈"],
    goods: [
      { id: "baked-bun", nameZh: "炊饼", nameEn: "steamed bun", kind: "consumable", priceLo: 2, priceHi: 5 },
      { id: "rice-wine", nameZh: "米酒", nameEn: "rice wine", kind: "consumable", priceLo: 4, priceHi: 9 },
      { id: "sugar-figure", nameZh: "糖人", nameEn: "sugar figurine", kind: "consumable", priceLo: 2, priceHi: 6 },
      { id: "hot-soup", nameZh: "羊肉汤", nameEn: "mutton soup", kind: "consumable", priceLo: 3, priceHi: 8 },
    ],
  },
  {
    key: "healer",
    occupationZh: "药铺郎中",
    occupationEn: "herbalist",
    match: ["医", "药", "郎中", "大夫", "heal", "doctor", "herb", "medic"],
    goods: [
      { id: "herb", nameZh: "金疮草药", nameEn: "wound herb", kind: "consumable", priceLo: 5, priceHi: 12 },
      { id: "plaster", nameZh: "膏药", nameEn: "medicinal plaster", kind: "consumable", priceLo: 4, priceHi: 10 },
      { id: "tonic", nameZh: "安神汤剂", nameEn: "calming tonic", kind: "consumable", priceLo: 8, priceHi: 16 },
    ],
  },
  {
    key: "smith",
    occupationZh: "铁匠铺",
    occupationEn: "blacksmith",
    match: ["铁", "匠", "工", "smith", "forge", "craft"],
    goods: [
      { id: "iron-tool", nameZh: "铁制器具", nameEn: "iron tool", kind: "tool", priceLo: 10, priceHi: 22 },
      { id: "rope", nameZh: "麻绳", nameEn: "hemp rope", kind: "tool", priceLo: 3, priceHi: 7 },
      { id: "lamp-oil", nameZh: "灯油", nameEn: "lamp oil", kind: "consumable", priceLo: 4, priceHi: 9 },
    ],
  },
  {
    key: "scholar",
    occupationZh: "文房书肆",
    occupationEn: "stationer",
    match: ["文", "书", "官", "吏", "judge", "scholar", "clerk", "scribe", "magistrate", "判", "衙"],
    goods: [
      { id: "brush", nameZh: "湖笔", nameEn: "writing brush", kind: "tool", priceLo: 6, priceHi: 14 },
      { id: "inkstick", nameZh: "徽墨", nameEn: "ink stick", kind: "consumable", priceLo: 5, priceHi: 11 },
      { id: "paper", nameZh: "宣纸", nameEn: "xuan paper", kind: "consumable", priceLo: 4, priceHi: 9 },
      { id: "scroll", nameZh: "古卷", nameEn: "old scroll", kind: "treasure", priceLo: 14, priceHi: 28 },
    ],
  },
  {
    key: "monk",
    occupationZh: "寺中香摊",
    occupationEn: "temple keeper",
    match: ["僧", "道", "寺", "庙", "monk", "priest", "temple", "shrine"],
    goods: [
      { id: "incense", nameZh: "线香", nameEn: "incense", kind: "consumable", priceLo: 2, priceHi: 6 },
      { id: "talisman", nameZh: "平安符", nameEn: "talisman", kind: "treasure", priceLo: 6, priceHi: 13 },
      { id: "beads", nameZh: "念珠", nameEn: "prayer beads", kind: "treasure", priceLo: 8, priceHi: 16 },
    ],
  },
  {
    key: "guard",
    occupationZh: "军备杂货",
    occupationEn: "garrison quartermaster",
    match: ["兵", "卫", "将", "校尉", "guard", "soldier", "captain", "warrior"],
    goods: [
      { id: "arrow", nameZh: "羽箭", nameEn: "arrows", kind: "tool", priceLo: 3, priceHi: 8 },
      { id: "leather-armor", nameZh: "皮甲", nameEn: "leather armor", kind: "tool", priceLo: 16, priceHi: 30 },
      { id: "short-knife", nameZh: "短刀", nameEn: "short knife", kind: "tool", priceLo: 10, priceHi: 20 },
    ],
  },
];

/** 通用兜底：货郎杂货（无职业匹配时使用）。 */
export const DEFAULT_OCCUPATION = {
  key: "peddler",
  occupationZh: "走街货郎",
  occupationEn: "street peddler",
  goods: [
    { id: "straw-sandal", nameZh: "草鞋", nameEn: "straw sandals", kind: "tool", priceLo: 2, priceHi: 5 },
    { id: "cloth", nameZh: "布巾", nameEn: "cloth", kind: "consumable", priceLo: 3, priceHi: 7 },
    { id: "bronze-mirror", nameZh: "铜镜", nameEn: "bronze mirror", kind: "treasure", priceLo: 9, priceHi: 18 },
    { id: "snack", nameZh: "蜜饯零嘴", nameEn: "candied snack", kind: "consumable", priceLo: 2, priceHi: 5 },
  ],
};

/** 按角色文本（role/name/tags/动机）关键词确定性选职业；无匹配回退货郎。 */
export function occupationFor(text) {
  const hay = String(text || "").toLowerCase();
  for (const occ of OCCUPATIONS) {
    if (occ.match.some((kw) => hay.includes(kw.toLowerCase()))) return occ;
  }
  return DEFAULT_OCCUPATION;
}
