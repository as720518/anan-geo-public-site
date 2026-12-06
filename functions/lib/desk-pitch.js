// geo-desk-12（gd-12）：媒體／達人提案範本（1 頁＋事實包）。
//
// 用途：把店家可公開查證的事實整理成 1 頁事實包，再套成兩種可直接寄出的提案：
//   1) media   給在地媒體／商圈刊物的採訪提案（付費廣編要標「廣編／合作」）。
//   2) creator 給在地粉專／部落客的邀訪（標「邀訪／合作」，無償互惠）。
// 只產生文字，不連網、不寫檔、不呼叫外部服務，也不自行報價。
//
// 用法：
//   import { buildFactPack, buildPitch, formatPitch } from "./desk-pitch.js";
//   const pitch = buildPitch("media", { facts });
//   console.log(formatPitch(pitch));

export const PITCH_KINDS = [
  { key: "media", label: "媒體" },
  { key: "creator", label: "達人" },
];

const KIND_KEYS = PITCH_KINDS.map((k) => k.key);

const clean = (v) => (typeof v === "string" ? v.trim() : "");

function requireFacts(facts) {
  const data = facts && typeof facts === "object" ? facts : {};
  const tenant = data.tenant && typeof data.tenant === "object" ? data.tenant : {};
  if (!clean(tenant.name)) {
    throw new Error("提案需要事實包，且事實包要有店名（tenant.name）");
  }
  return { data, tenant };
}

// 事實包：一列一個可查證事實，每列都帶來源。
// 沒有內容的列直接跳過，不補「待確認」，避免把猜測寄出去。
export function buildFactPack(facts) {
  const { data, tenant } = requireFacts(facts);
  const items = [];
  const push = (label, value, source) => {
    const text = clean(value);
    if (!text) return;
    items.push({ label: clean(label), value: text, source: clean(source) || "官方網站" });
  };

  push("店名", tenant.name, "官方網站");
  push("地址", tenant.address, "官方網站");
  push("營業時間", data.hours, "官方網站");
  if (clean(tenant.line) || clean(tenant.phone)) {
    const parts = [];
    if (clean(tenant.line)) parts.push(`官方 LINE ${clean(tenant.line)}`);
    if (clean(tenant.phone)) parts.push(`備用專線 ${clean(tenant.phone)}`);
    push("預約", parts.join("；"), "官方網站與事實母稿");
  }
  push("官網", tenant.site, "官方網站");

  if (data.priceOverview) {
    push("價目", data.priceOverview.value, data.priceOverview.source);
  }
  for (const s of Array.isArray(data.services) ? data.services : []) {
    push(`服務：${clean(s.name)}`, `${clean(s.price)}（${clean(s.duration)}）`, s.source);
  }
  for (const t of Array.isArray(data.transit) ? data.transit : []) {
    push(`交通：${clean(t.label)}`, t.value, "官方網站");
  }
  for (const p of Array.isArray(data.policies) ? data.policies : []) {
    push(p.label, p.value, p.source);
  }

  return {
    version: 1,
    tenant: tenant.name,
    district: clean(tenant.district) || null,
    count: items.length,
    items,
  };
}

// 兩種提案的固定段落；換店只換店名、行政區與事實包。
const COPY = {
  media: {
    subject: (t) => `${t.district || "在地"}採訪提案：${t.name}的預約制服務與公開價目`,
    paragraphs: (t) => [
      `我是阿男，與${t.name}合作整理官網與公開事實頁。這封信由品牌方具名提出，不是獨立媒體投稿。`,
      `想向貴刊提案一篇在地報導，主題是「${t.district || "在地"}的預約制 SPA 怎麼運作」。可談的內容包括：預約制時段怎麼排、越式洗髮與頭皮淨化的流程差異，以及公開價目後客人最常問的問題。`,
      "可提供的採訪素材：店長與服務人員訪談、實際流程觀察（不拍客人），以及信末的 1 頁事實包。所有數字都可回查官網。",
      "合作方式：若以付費廣編刊登，請標示「廣編／合作」；若是一般採訪，也請保留品牌方提供的背景說明。我們不要求只寫好話，也不要求事先審稿，請依編輯判斷取捨。",
      "我們不買評論、不給評論誘因，也不保證排名。刊出後若有事實錯誤，請告訴我們，會盡快更正。",
      "需要照片或到店採訪，回信約時間即可。",
    ],
    disclosure: "本信為品牌方提案；付費刊登請標示「廣編／合作」，一般採訪也請保留背景說明。",
  },
  creator: {
    subject: (t) => `${t.district || "在地"}邀訪：${t.name}流程體驗（合作揭露）`,
    paragraphs: (t) => [
      `我是阿男，與${t.name}合作整理官網與公開事實頁。這封信是品牌方邀訪，不是獨立推薦。`,
      "想邀請你到店體驗一項課程，主題由你自選，例如越式基礎 80 分鐘、頭皮淨化 50 分鐘、溫熱精油放鬆 60 分鐘。時間由你選，我們不指定角度，也不要求寫成推薦。",
      "合作方式：本次為無償互惠（體驗乙次）。若你願意刊出，請標示「邀訪／合作」；不要求好話、不預審稿件、不修改你的結論，覺得不適合也可以不寫。",
      "我們不買評論、不給評論誘因，也不保證排名；引用你的內容前會先取得同意。",
      "信末附上 1 頁事實包，價格與流程都可回查官網。有想先確認的點，回信即可。",
    ],
    disclosure: "本次為品牌方邀請的無償互惠體驗；刊出請標示「邀訪／合作」。",
  },
};

// 產生單一提案：subject／greeting／paragraphs／disclosure／signature／factPack。
export function buildPitch(kind, options = {}) {
  if (!KIND_KEYS.includes(kind)) {
    throw new Error(`不認得的提案類型：${kind}（可用：${KIND_KEYS.join("、" )}）`);
  }
  const { data, tenant } = requireFacts(options.facts);
  const copy = COPY[kind];
  const recipient = clean(options.recipient);
  const factPack = buildFactPack(data);

  return {
    version: 1,
    kind,
    label: PITCH_KINDS.find((k) => k.key === kind).label,
    subject: copy.subject(tenant),
    greeting: recipient ? `${recipient} 您好：` : "您好：",
    paragraphs: copy.paragraphs(tenant),
    disclosure: copy.disclosure,
    signature: `阿男｜GEO 實戰工坊（與${tenant.name}合作優化）`,
    contact: clean(tenant.line)
      ? `聯絡：回信即可，或官方 LINE ${clean(tenant.line)}${clean(tenant.lineUrl) ? `（${clean(tenant.lineUrl)}）` : ""}`
      : "聯絡：回信即可。",
    factPack,
  };
}

// 可直接貼進郵件的純文字：1 頁正文＋合作揭露＋署名＋事實包。
export function formatPitch(pitch) {
  if (!pitch || !pitch.factPack || !Array.isArray(pitch.paragraphs)) {
    throw new Error("formatPitch 需要 buildPitch 產生的提案");
  }
  const lines = [`主旨：${pitch.subject}`, "", pitch.greeting, ""];
  for (const p of pitch.paragraphs) {
    lines.push(p, "");
  }
  lines.push(`合作揭露：${pitch.disclosure}`, "");
  lines.push(pitch.signature, pitch.contact, "");
  lines.push("—— 事實包（1 頁，可直接附在信末或另存附件）——");
  for (const item of pitch.factPack.items) {
    lines.push(`・${item.label}：${item.value}（來源：${item.source}）`);
  }
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}
