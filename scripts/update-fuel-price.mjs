import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const sourceUrl = "https://vipmbr.cpc.com.tw/openData/MainProdListPrice";
const outputUrl = new URL("../public/data/fuel-price.json", import.meta.url);

export function parseCpcRetail95(rows) {
  if (!Array.isArray(rows)) throw new Error("中油牌價格式錯誤：預期 JSON 陣列");
  const matches = rows.filter((row) =>
    String(row?.["型別名稱"]).trim() === "汽柴油零售" &&
    String(row?.["產品編號"]).trim() === "113F 1209500" &&
    String(row?.["產品名稱"]).trim() === "95無鉛汽油" &&
    String(row?.["交貨地點"]).trim() === "中油自營站" &&
    String(row?.["計價單位"]).replace(/\s/g, "") === "元/公升"
  );
  if (matches.length !== 1) throw new Error("找不到唯一的中油自營站 95 無鉛零售牌價");
  const row = matches[0];
  const price = row["參考牌價_金額"];
  if (!Number.isFinite(price) || price < 10 || price > 60) {
    throw new Error("中油 95 無鉛零售牌價超出合理範圍");
  }
  const rawDate = row["牌價生效日期"];
  const parts = typeof rawDate === "string" && /^(\d{3})(\d{2})(\d{2})$/.exec(rawDate);
  if (!parts || Number(parts[1]) === 0) throw new Error("中油牌價生效日期格式錯誤");
  const effectiveDate = `${Number(parts[1]) + 1911}-${parts[2]}-${parts[3]}`;
  const date = new Date(`${effectiveDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== effectiveDate) {
    throw new Error("中油牌價生效日期不存在");
  }
  return { price, effectiveDate };
}

export async function updateFuelPrice({ fetchPrice = fetch, output = outputUrl, now = new Date() } = {}) {
  const response = await fetchPrice(sourceUrl, {
    headers: { "user-agent": "carpool-fare-calculator/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`中油牌價下載失敗：HTTP ${response.status}`);
  const latest = parseCpcRetail95(await response.json());
  const previous = JSON.parse(await readFile(output, "utf8"));

  const taipeiDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  if (latest.effectiveDate < previous.effectiveDate) {
    throw new Error(`拒絕覆寫較新的牌價：${latest.effectiveDate} < ${previous.effectiveDate}`);
  }
  if (latest.effectiveDate > taipeiDate) {
    return `牌價尚未生效，保留原資料（新牌價：${latest.effectiveDate}）`;
  }
  if (previous.price === latest.price && previous.effectiveDate === latest.effectiveDate) {
    return `牌價未變：95 無鉛 ${latest.price} 元／L（${latest.effectiveDate}）`;
  }

  const next = {
    source: "台灣中油",
    fuelType: "95無鉛汽油",
    ...latest,
    updatedAt: now.toISOString(),
  };
  await writeFile(output, `${JSON.stringify(next, null, 2)}\n`);
  return `已更新：95 無鉛 ${latest.price} 元／L（${latest.effectiveDate}）`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await updateFuelPrice());
}
