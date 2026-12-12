import assert from "node:assert/strict";
import test from "node:test";
import { calculateTrip } from "../lib/trip.ts";

const trip = {
  mode: "everyone", distance: 100, rate: 7, efficiency: 9, fuelPrice: 32.7,
  totalPeople: 4, freePassengers: 0, roundTo: 10, etcEstimate: 50, etcActual: "", parking: 100, other: 30,
  passengers: ["駕駛", "甲", "乙", "丙"].map((name, id) => ({ id: String(id), name, weight: 100 })),
};
const charges = value => value.shares.map(x => x.suggested);

test("splits regular costs; actual ETC of zero overrides an estimate", () => {
  const standard = calculateTrip(trip);
  assert.equal(standard.total, 880);
  assert.deepEqual(charges(standard), [220, 220, 220]);
  assert.equal(standard.driverSuggested, 220);
  assert.equal(calculateTrip({ ...trip, etcActual: 0 }).total, 830);
});
test("does not bill exempt passengers in owner or pure-fuel mode", () => {
  for (const mode of ["owner", "fuel"]) {
    const result = calculateTrip({ ...trip, mode, freePassengers: 3 });
    assert.equal(result.eligible, 0);
    assert.equal(result.collected, 0);
    assert.deepEqual(charges(result), []);
  }
});
test("splits cents exactly unless a round-up is requested", () => {
  const noRound = calculateTrip({ ...trip, parking: 1, etcEstimate: 0, other: 0, roundTo: 0 });
  assert.equal(noRound.driverSuggested, 175.25);
  assert.deepEqual(charges(noRound), [175.25, 175.25, 175.25]);
  assert.equal(noRound.margin, 0);
  const remainder = calculateTrip({ ...trip, totalPeople: 3, parking: 1, etcEstimate: 0, other: 0, roundTo: 0 });
  assert.equal(remainder.margin, 0);
  const boundary = calculateTrip({ ...trip, mode: "owner", totalPeople: 2, distance: 33.2, rate: 7.5, parking: 1, etcEstimate: 0, other: 0 });
  assert.equal(boundary.total, 250);
  assert.deepEqual(charges(boundary), [250]);
});
test("uses the lowest paid amount; excludes driver and zero weights from passenger count", () => {
  const weighted = calculateTrip({ ...trip, etcEstimate: 0, parking: 0, other: 0,
    passengers: trip.passengers.map((p, i) => ({ ...p, weight: [100, 100, 50, 0][i] })) });
  assert.equal(weighted.eligible, 2);
  assert.deepEqual(charges(weighted), [280, 140, 0]);
  assert.equal(weighted.lowestFare, 140);
});
test("does not calculate if fuel inputs are blank or invalid", () => {
  for (const efficiency of ["", 0, NaN]) {
    const result = calculateTrip({ ...trip, mode: "fuel", efficiency });
    assert.equal(result.ready, false);
    assert.equal(result.total, 0);
  }
});
