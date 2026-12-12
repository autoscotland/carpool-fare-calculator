import { mkdir, writeFile } from "node:fs/promises";

const PRICE_URL =
  "https://www.freeway.gov.tw/Download_File_Direct.ashx?FileConditionsID=1&id=112";
const FREE_ROADS = {
  國道二號:
    "https://www.freeway.gov.tw/Upload/DownloadFiles/%e5%9c%8b%e9%81%932%e8%99%9f_554336.csv",
  國道二甲:
    "https://www.freeway.gov.tw/Upload/DownloadFiles/%e5%9c%8b%e9%81%932%e7%94%b2_562622.csv",
  國道四號:
    "https://www.freeway.gov.tw/Upload/DownloadFiles/%e5%9c%8b%e9%81%934%e8%99%9f_112696.csv",
  國道六號:
    "https://www.freeway.gov.tw/Upload/DownloadFiles/%e5%9c%8b%e9%81%936%e8%99%9f_160056.csv",
  國道八號:
    "https://www.freeway.gov.tw/Upload/DownloadFiles/%e5%9c%8b%e9%81%938%e8%99%9f_164410.csv",
  國道十號:
    "https://www.freeway.gov.tw/Upload/DownloadFiles/%e5%9c%8b%e9%81%9310%e8%99%9f_172464.csv",
};

const clean = (value = "") =>
  value
    .replace(/^\uFEFF/, "")
    .replace(/交流道/g, "")
    .replace(/^國道/, "國道")
    .replace(/台/g, "臺")
    .trim();

const parseCsv = (text) =>
  text
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(",").map((cell) => cell.trim()));

const priceResponse = await fetch(PRICE_URL, { signal: AbortSignal.timeout(20_000) });
if (!priceResponse.ok) throw new Error(`ETC 牌價下載失敗：${priceResponse.status}`);
const priceRows = parseCsv(await priceResponse.text());
if (priceRows.length < 300) throw new Error("ETC 牌價筆數不足，保留原資料");
const nodes = new Map();
const edges = [];

const addNode = (road, name, km = null) => {
  const id = `${road}|${clean(name)}`;
  if (!nodes.has(id)) nodes.set(id, { id, road, name: clean(name), km });
  return id;
};

for (const row of priceRows) {
  const [road, direction, , , fromName, toName, distance, smallCar] = row;
  if (!road || !/^[NSEW]$/.test(direction) || !fromName || !toName ||
      !distance || !smallCar || !Number.isFinite(Number(distance)) || !Number.isFinite(Number(smallCar)) ||
      Number(distance) < 0 || Number(smallCar) < 0) {
    throw new Error(`ETC 牌價格式錯誤：${row.join(",")}`);
  }
  const normalizedRoad = clean(road);
  const from = addNode(normalizedRoad, fromName);
  const to = addNode(normalizedRoad, toName);
  edges.push({
    from,
    to,
    road: normalizedRoad,
    direction,
    distance: Number(distance),
    toll: Number(smallCar),
  });
}

for (const [road, url] of Object.entries(FREE_ROADS)) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${road}交流道下載失敗：${response.status}`);
  const rows = parseCsv(new TextDecoder("big5").decode(await response.arrayBuffer()))
    .map(([name, km]) => ({ name: clean(name), km: Number(km) }))
    .filter((row) => row.name && Number.isFinite(row.km))
    .sort((a, b) => a.km - b.km);
  if (rows.length < 2) throw new Error(`${road}交流道資料格式錯誤`);
  rows.forEach((row) => addNode(road, row.name, row.km));
  for (let index = 0; index < rows.length - 1; index += 1) {
    const from = addNode(road, rows[index].name, rows[index].km);
    const to = addNode(road, rows[index + 1].name, rows[index + 1].km);
    const distance = Math.abs(rows[index + 1].km - rows[index].km);
    edges.push({ from, to, road, direction: "E/S", distance, toll: 0 });
    edges.push({ from: to, to: from, road, direction: "W/N", distance, toll: 0 });
  }
}

// Ramp directions affect entry/exit only; through traffic on the mainline is unchanged.
for (const [id, entryDirections, exitDirections] of [
  ["國道一號|北外環", ["N"], ["S"]],
  ["國道一號|八堵", ["S"], ["N"]],
  ["國道一號|東湖", ["S"], ["N"]],
  ["國道一號高架|下塔悠出口匝道", [], ["N"]],
]) {
  const node = nodes.get(id);
  if (!node) throw new Error(`找不到官方交流道節點：${id}`);
  Object.assign(node, { entryDirections, exitDirections });
}

const xizhi1 = "國道一號|汐止&汐止系統";
const xizhi3 = "國道三號|汐止系統";
const xizhiElevated = "國道一號高架|汐止&汐止系統";
const airportElevated = "國道一號高架|機場系統";
const airport1 = "國道一號|機場系統";
const airport2 = "國道二號|機場系統";
const explicit = (from, fromDirection, to, toDirection) => {
  if (!nodes.has(from) || !nodes.has(to)) throw new Error(`找不到轉接交流道：${from} → ${to}`);
  edges.push({ from, to, road: "系統轉接", direction: "X", distance: 0, toll: 0, fromDirection, toDirection });
};
// https://www.freeway.gov.tw/Road.aspx?RID=1800 and
// https://www.freeway.gov.tw/Publish.aspx?cnid=195&p=44454
explicit(xizhi1, "S", xizhi3, "S");
explicit(xizhi3, "N", xizhi1, "N");
explicit(xizhi1, "N", xizhi3, "S");
explicit(xizhi3, "N", xizhi1, "S");
explicit(xizhi1, "S", xizhiElevated, "S");
explicit(xizhiElevated, "N", xizhi1, "N");
// The elevated airport interchange only joins the airport side of 國2.
for (const dir of ["N", "S"]) {
  explicit(airportElevated, dir, airport2, "W");
  explicit(airport2, "E", airportElevated, dir);
}
const pair = (a, b) => [a, b].sort().join("\n");
const bypassed = new Set([pair(xizhi1, xizhiElevated), pair(airportElevated, airport1), pair(airportElevated, airport2)]);

// 國3甲 official CSV uses S toward 木柵 and N toward 臺北.
// https://www.freeway.gov.tw/Publish.aspx?cnid=1906&p=4622
for (const dir of ["N", "S"]) {
  explicit("國道三甲|木柵", "S", "國道三號|木柵", dir);
  explicit("國道三號|木柵", dir, "國道三甲|木柵", "N");
}
// https://www.freeway.gov.tw/Publish.aspx?cnid=1906&p=4618
explicit("國道二甲|大園", "E", "國道二號|大園", "E");
explicit("國道二號|大園", "W", "國道二甲|大園", "W");

const systemGroups = new Map();
for (const node of nodes.values()) {
  if (!node.name.includes("系統")) continue;
  const key = node.name.replace(/[（(].*?[）)]/g, "");
  const group = systemGroups.get(key) ?? [];
  group.push(node);
  systemGroups.set(key, group);
}

for (const group of systemGroups.values()) {
  for (const from of group) {
    for (const to of group) {
      if (from.id === to.id || from.road === to.road || bypassed.has(pair(from.id, to.id))) continue;
      edges.push({ from: from.id, to: to.id, road: "系統轉接", direction: "X", distance: 0, toll: 0 });
    }
  }
}

const data = {
  meta: {
    source: "交通部高速公路局政府開放資料",
    priceDataset: "https://data.gov.tw/dataset/21165",
    interchangeDataset: "https://data.gov.tw/dataset/166496",
    downloadedAt: new Date().toISOString(),
    note: "門架牌價供一般日小型車通行費估算；實際扣款依車輛每日行程與特殊費率結算。",
  },
  nodes: [...nodes.values()].sort((a, b) => a.road.localeCompare(b.road, "zh-Hant") || (a.km ?? 0) - (b.km ?? 0)),
  edges,
};

await mkdir(new URL("../public/data/", import.meta.url), { recursive: true });
await writeFile(new URL("../public/data/etc-network.json", import.meta.url), JSON.stringify(data));
console.log(`已產生 ${data.nodes.length} 個交流道、${data.edges.length} 條有向路段`);
