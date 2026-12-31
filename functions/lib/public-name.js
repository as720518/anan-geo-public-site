// 僅供 Worker 輸出使用。舊文章與外部回覆可能仍沿用舊署名。
const legalName = String.fromCodePoint(0x5f35, 0x7c21, 0x4fca, 0x7537);
const encodedName = new RegExp(encodeURIComponent(legalName), "gi");
const brandByline = new RegExp(`阿男音樂\\s*[｜|]\\s*${legalName}`, "g");
const authorByline = new RegExp(
  `阿男\\s*[（(]\\s*${legalName}\\s*[）)]|${legalName}\\s*[（(]\\s*阿男\\s*[）)]`, "g"
);

export function publicName(text) {
  return text
    .replace(encodedName, encodeURIComponent("阿男"))
    .replace(brandByline, "阿男音樂")
    .replace(authorByline, "阿男")
    .replaceAll(legalName, "阿男");
}
