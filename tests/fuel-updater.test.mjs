import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseCpcRetail95, updateFuelPrice } from "../scripts/update-fuel-price.mjs";

const retail95 = {
  型別名稱: "汽柴油零售",
  產品編號: "113F 1209500",
  產品名稱: "95無鉛汽油",
  交貨地點: "中油自營站",
  計價單位: "元/ 公升",
  參考牌價_金額: 32.7,
  牌價生效日期: "1151207",
};
const saved = {
  source: "台灣中油",
  fuelType: "95無鉛汽油",
  price: 32.7,
  effectiveDate: "2026-12-07",
  updatedAt: "2026-12-07T01:00:00.000Z",
};
const original = `${JSON.stringify(saved, null, 2)}\n`;
const taipeiMonday = new Date("2026-12-13T16:00:00.000Z");

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "fuel-update-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, "fuel-price.json");
  await writeFile(output, original);
  return {
    read: () => readFile(output, "utf8"),
    run: (rows, now = taipeiMonday) => updateFuelPrice({
      output, now, fetchPrice: async () => Response.json(rows),
    }),
    output,
  };
}

test("selects the retail 95 price for CPC's own stations and converts the ROC date", () => {
  assert.deepEqual(parseCpcRetail95([
    null,
    { ...retail95, 型別名稱: "批售", 參考牌價_金額: 31 },
    { ...retail95, 交貨地點: "其他站" },
    { ...retail95, 產品編號: "113F 1209800", 產品名稱: "98無鉛汽油" },
    retail95,
  ]), { price: 32.7, effectiveDate: "2026-12-07" });
});

test("rejects invalid payloads, duplicate rows, nonnumeric price and impossible dates", () => {
  for (const rows of [
    {}, [], [retail95, retail95],
    [{ ...retail95, 參考牌價_金額: "32.7" }],
    [{ ...retail95, 參考牌價_金額: 99 }],
    [{ ...retail95, 牌價生效日期: "1150230" }],
    [{ ...retail95, 牌價生效日期: "115/12/07" }],
  ]) assert.throws(() => parseCpcRetail95(rows));
});

test("leaves identical data and its timestamp untouched", async (t) => {
  const f = await fixture(t);
  assert.match(await f.run([retail95]), /牌價未變/);
  assert.equal(await f.read(), original);
});

test("publishes the new value at Taiwan midnight, not before", async (t) => {
  const f = await fixture(t);
  const rows = [{ ...retail95, 參考牌價_金額: 32.8, 牌價生效日期: "1151214" }];
  assert.match(await f.run(rows, new Date(taipeiMonday.getTime() - 1)), /尚未生效/);
  assert.equal(await f.read(), original);
  assert.match(await f.run(rows), /已更新/);
  assert.deepEqual(JSON.parse(await f.read()), {
    ...saved, price: 32.8, effectiveDate: "2026-12-14", updatedAt: taipeiMonday.toISOString(),
  });
});

test("preserves last good data on old dates, malformed responses and HTTP failures", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.run([{ ...retail95, 牌價生效日期: "1151130" }]), /拒絕覆寫/);
  await assert.rejects(f.run({ error: "not the feed" }), /格式錯誤/);
  await assert.rejects(updateFuelPrice({
    output: f.output, fetchPrice: async () => new Response("Unavailable", { status: 503 }),
  }), /HTTP 503/);
  assert.equal(await f.read(), original);
});
