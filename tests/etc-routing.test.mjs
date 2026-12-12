import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { estimateEtcToll, findEtcRoute } from "../lib/etc.ts";

const network = JSON.parse(
  await readFile(new URL("../public/data/etc-network.json", import.meta.url), "utf8"),
);
const node = (road, name) =>
  network.nodes.find((item) => item.road === road && item.name === name);

test("calculates a directed single-highway ETC route", () => {
  const start = node("國道三號", "燕巢系統");
  const end = node("國道三號", "白河");
  const route = findEtcRoute(network, start.id, end.id);
  assert.ok(route);
  assert.ok(route.distance > 60);
  assert.ok(route.toll > 70);
  assert.deepEqual(route.roads, ["國道三號"]);
});

test("connects a free highway to a tolled highway at a system interchange", () => {
  const start = node("國道十號", "仁武");
  const end = node("國道三號", "白河");
  const route = findEtcRoute(network, start.id, end.id);
  assert.ok(route);
  assert.ok(route.roads.includes("國道十號"));
  assert.ok(route.roads.includes("國道三號"));
  assert.ok(route.toll > 0);
});

test("returns null for invalid or identical endpoints", () => {
  const start = node("國道三號", "白河");
  assert.equal(findEtcRoute(network, "", start.id), null);
  assert.equal(findEtcRoute(network, start.id, start.id), null);
});

const route = (a, b) => findEtcRoute(network, a, b);

test("uses permitted short ramps between 國1 and 國3 at 汐止", () => {
  const a = "國道一號|五堵", b = "國道三號|新臺五路";
  for (const r of [route(a, b), route(b, a)]) {
    assert.equal(r.distance, 5.8);
    assert.equal(r.toll, 6.9);
    assert.ok(r.stops.includes("汐止系統"));
    assert.ok(!r.roads.includes("國道二號"));
  }
});

test("joins 國3甲 at 木柵 and 國2甲 at 大園", () => {
  assert.equal(route("國道三甲|臺北端", "國道三號|新店").toll, 13.6);
  assert.equal(route("國道三號|新店", "國道三甲|臺北端").toll, 13.6);
  assert.equal(route("國道二甲|圳頭", "國道二號|大竹").distance, 5);
  assert.equal(route("國道二號|大竹", "國道二甲|圳頭").distance, 5);
});

test("allows only northbound entry and southbound exit at 北外環", () => {
  const ramp = "國道一號|北外環", north = "國道一號|臺南系統", south = "國道一號|永康";
  const ids = [ramp, north, south];
  const local = { ...network, nodes: network.nodes.filter(n => ids.includes(n.id)),
    edges: network.edges.filter(e => ids.includes(e.from) && ids.includes(e.to)) };
  assert.equal(findEtcRoute(local, ramp, north).toll, 2.5);
  assert.equal(findEtcRoute(local, north, ramp).toll, 2.5);
  assert.equal(findEtcRoute(local, ramp, south), null);
  assert.equal(findEtcRoute(local, south, ramp), null);
  assert.equal(findEtcRoute(local, south, north).toll, 4.9);
});

test("applies daily eTag pricing, separate-day credits, long-distance tiers and precise rounding", () => {
  const a = "國道十號|仁武", b = "國道三號|白河";
  const outbound = route(a, b), inbound = route(b, a);
  assert.equal(estimateEtcToll(outbound, inbound), 132);
  assert.equal(estimateEtcToll(outbound, inbound, { sameDay: false }), 110);
  assert.equal(estimateEtcToll(outbound, inbound, { eTagDiscount: false }), 146);
  assert.equal(estimateEtcToll(outbound, inbound, { useGross: true }), 170);
  assert.equal(estimateEtcToll(outbound, null, { priorGross: 24 }), 77);
  const x = "國道一號|高科", y = "國道一號|岡山";
  assert.equal(estimateEtcToll(route(x, y), route(y, x)), 0);
  assert.equal(estimateEtcToll({ ...outbound, toll: 389.6 }), 295); // official QID=36 example
  assert.equal(estimateEtcToll({ ...outbound, toll: 389.4999999999999 }, null, { useGross: true }), 390);
});
