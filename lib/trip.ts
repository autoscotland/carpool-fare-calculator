import { syncPassengersToPeople, type Passenger } from "./passengers.ts";

export type Mode = "owner" | "everyone" | "fuel";
export type RoundTo = 0 | 10 | 50 | 100;
export type Trip = {
  id: string;
  name: string;
  route: string;
  distance: number | "";
  mode: Mode;
  rate: number;
  autoFuelRate: boolean;
  fuelReferencePrice: number;
  fuelEffectiveDate: string;
  efficiency: number | "";
  fuelPrice: number | "";
  autoPureFuelPrice?: boolean;
  etcEstimate: number;
  etcEstimateOrigin?: "route" | "manual" | "pending";
  etcActual: number | "";
  parking: number;
  other: number;
  roundTo: RoundTo;
  totalPeople: number;
  freePassengers: number;
  passengers: Passenger[];
  savedAt?: string;
};

const valid = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const cost = (value: unknown) => valid(value) ? value : 0;
const tolerance = (value: number) => Number.EPSILON * Math.max(1, Math.abs(value)) * 8;
const cents = (value: number) => Math.round(value * 100 + tolerance(value * 100));
const ceilTo = (value: number, unit: number) => {
  const quotient = value / unit;
  return Math.max(0, Math.ceil(quotient - tolerance(quotient))) * unit;
};

export function calculateTrip(trip: Trip) {
  const hasDistance = valid(trip.distance) && trip.distance > 0;
  const distance = cost(trip.distance);
  const hasFuelInputs = trip.mode === "fuel"
    ? valid(trip.efficiency) && trip.efficiency > 0 && valid(trip.fuelPrice) && trip.fuelPrice > 0
    : valid(trip.rate);
  const etc = cost(trip.etcActual === "" ? trip.etcEstimate : trip.etcActual);
  const rawMileage = !hasDistance || !hasFuelInputs ? 0 : trip.mode === "fuel"
    ? distance / Number(trip.efficiency) * Number(trip.fuelPrice)
    : distance * trip.rate;
  const rawTotal = rawMileage + etc + cost(trip.parking) + cost(trip.other);
  const ready = hasDistance && hasFuelInputs && Number.isSafeInteger(cents(rawTotal));
  const mileage = ready ? rawMileage : 0;
  const totalCents = ready ? cents(rawTotal) : 0;
  const total = totalCents / 100;
  const people = Math.min(100, Math.max(2, Math.floor(cost(trip.totalPeople))));
  const free = Math.min(people - 1, Math.floor(cost(trip.freePassengers)));
  const roster = syncPassengersToPeople(trip.passengers, people);
  const driver = roster[0];
  const passengers = roster.slice(1, people - free);
  const driverWeight = trip.mode === "everyone" ? cost(driver.weight) : 0;
  const weights = [driverWeight, ...passengers.map(person => cost(person.weight))];
  const biggest = weights.reduce((max, w) => Math.max(max, w), 0);
  const scaled = weights.map(w => biggest ? w / biggest : 0);
  const weightTotal = scaled.reduce((sum, w) => sum + w, 0);
  const quotas = scaled.map(w => weightTotal ? totalCents * (w / weightTotal) : 0);
  const unit = trip.roundTo;
  const suggested = unit ? quotas.map(q => ceilTo(q / 100, unit)) : (() => {
    // Largest remainders assign leftover cents deterministically, so shares reconcile.
    const amounts = quotas.map(q => Math.floor(q));
    let pennies = weightTotal ? totalCents - amounts.reduce((sum, q) => sum + q, 0) : 0;
    const order = quotas.map((q, i) => ({ i, remainder: q - amounts[i] }))
      .filter(({ i }) => weights[i] > 0)
      .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
    for (const { i } of order) if (pennies-- > 0) amounts[i] += 1;
    return amounts.map(q => q / 100);
  })();
  const shares = passengers.map((person, i) => ({ ...person, raw: quotas[i + 1] / 100, suggested: suggested[i + 1] }));
  const collectedCents = shares.reduce((sum, person) => sum + cents(person.suggested), 0);
  const collected = collectedCents / 100;
  const driverSuggested = suggested[0];
  const driverShare = trip.mode === "everyone" ? quotas[0] / 100 : Math.max(0, totalCents - collectedCents) / 100;
  const paidShares = shares.filter(person => cost(person.weight) > 0);
  const eligible = paidShares.length;
  return {
    ready, hasDistance, hasFuelInputs, etc, mileage, subtotal: total, total, eligible, driver, shares,
    paidShares, collected, driverShare, driverSuggested,
    margin: (collectedCents + cents(driverSuggested) - totalCents) / 100,
    lowestFare: eligible ? paidShares.reduce((min, person) => Math.min(min, person.suggested), Infinity) : 0,
  };
}
