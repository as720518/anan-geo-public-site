// geo-desk-7（gd-07）：訪談 15 題產生器。
//
// 用途：店家健檢第一輪，向三個角色各問 5 題，總共 15 題。
// 題目固定，換店只換標頭的店名與行政區，不改題目，方便跨店比較。
// 只產生文字，不連網、不寫檔、不呼叫外部服務。
//
// 用法：
//   import { buildInterview, formatInterview } from "./desk-interview.js";
//   const data = buildInterview({ tenantName: "夏朵 SPA 美容美體", district: "楠梓區" });
//   console.log(formatInterview(data));

export const TOTAL_QUESTIONS = 15;

// 固定順序：老闆／店長 → 服務人員 → 預約客服。
// 每題都是現場可以開口問的白話句，不用專業術語。
export const INTERVIEW_ROLES = [
  {
    key: "owner",
    label: "老闆／店長",
    questions: [
      "最想被哪些新客找到？",
      "哪三項最賺、哪三項最常被問？",
      "客人最常誤會什麼？",
      "同區最佩服或最不想被比較的店是哪一間？",
      "今年最想解決的現場問題是什麼？",
    ],
  },
  {
    key: "staff",
    label: "服務人員",
    questions: [
      "客人躺下前最常問什麼？",
      "哪個步驟最常被要求加做或跳過？",
      "客人最常說「早知道就……」的是什麼？",
      "哪種客人不適合這項課程？",
      "做完最常自己怎麼形容？",
    ],
  },
  {
    key: "booking",
    label: "預約客服",
    questions: [
      "預約第一句最常問什麼？",
      "哪三題每天重複？",
      "最常搞錯的價格或流程是什麼？",
      "什麼情況會取消或改期？",
      "從哪裡知道我們？",
    ],
  },
];

const clean = (v) => (typeof v === "string" ? v.trim() : "");

// 回傳固定結構：roles 內每題帶全域編號 1–15。
// tenantName／district 只放標頭，不影響題目。
export function buildInterview(options = {}) {
  const tenant = clean(options.tenantName);
  const district = clean(options.district);
  let no = 1;

  const roles = INTERVIEW_ROLES.map((role) => ({
    key: role.key,
    label: role.label,
    questions: role.questions.map((text) => ({
      no: no++,
      role: role.key,
      text,
    })),
  }));

  return {
    version: 1,
    tenant: tenant || null,
    district: district || null,
    total: TOTAL_QUESTIONS,
    roles,
  };
}

// 可列印、可存 PDF 的純文字；店名與行政區沒給就不印該行。
export function formatInterview(interview) {
  const data = interview && Array.isArray(interview.roles) ? interview : buildInterview();
  const lines = [`訪談題目（${data.total || TOTAL_QUESTIONS} 題）`];
  if (data.tenant) lines.push(`店家：${data.tenant}`);
  if (data.district) lines.push(`行政區：${data.district}`);
  lines.push("");

  for (const role of data.roles) {
    lines.push(role.label);
    for (const q of role.questions) {
      lines.push(`${q.no}. ${q.text}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}
