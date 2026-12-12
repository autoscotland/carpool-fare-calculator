export type EtcNode = {
  id: string;
  road: string;
  name: string;
  km: number | null;
  entryDirections?: string[];
  exitDirections?: string[];
};
export type EtcEdge = {
  from: string;
  to: string;
  road: string;
  direction: string;
  distance: number;
  toll: number;
  fromDirection?: string;
  toDirection?: string;
};
export type EtcNetwork = {
  meta: { source: string; downloadedAt: string; note: string };
  nodes: EtcNode[];
  edges: EtcEdge[];
};
export type EtcRoute = {
  distance: number;
  toll: number;
  roads: string[];
  stops: string[];
};

const heading = (direction: string) => direction === "E/S" ? "E" : direction === "W/N" ? "W" : direction;
const tenths = (value: number) => Math.round(value * 10);

export function findEtcRoute(network: EtcNetwork, start: string, end: string): EtcRoute | null {
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const origin = nodes.get(start);
  const destination = nodes.get(end);
  if (!origin || !destination || start === end) return null;
  const adjacency = new Map<string, EtcEdge[]>();
  for (const edge of network.edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge);
    adjacency.set(edge.from, list);
  }
  const initial = { id: start, dir: "", transferred: false, cost: 0, path: [] as EtcEdge[] };
  const pending = [initial];
  const best = new Map<string, number>();
  const keyOf = (id: string, dir: string, transferred: boolean) => `${id}/${dir}/${Number(transferred)}`;
  best.set(keyOf(start, "", false), 0);
  while (pending.length) {
    pending.sort((a, b) => b.cost - a.cost);
    const current = pending.pop();
    if (!current || current.cost > (best.get(keyOf(current.id, current.dir, current.transferred)) ?? Infinity)) continue;
    if (current.id === end && (!destination.exitDirections || destination.exitDirections.includes(current.dir))) {
      return {
        distance: current.path.reduce((sum, edge) => sum + tenths(edge.distance), 0) / 10,
        toll: current.path.reduce((sum, edge) => sum + tenths(edge.toll), 0) / 10,
        roads: [...new Set(current.path.map((edge) => edge.road).filter((road) => road !== "系統轉接"))],
        stops: [origin.name, ...current.path.map((edge) => nodes.get(edge.to)?.name ?? edge.to)],
      };
    }
    for (const edge of adjacency.get(current.id) ?? []) {
      if (edge.to === start) continue;
      const transfer = edge.road === "系統轉接";
      if (transfer && current.transferred) continue;
      const dir = transfer ? edge.toDirection ?? "" : heading(edge.direction);
      if (transfer ? (current.dir && edge.fromDirection && current.dir !== edge.fromDirection) : (current.dir && current.dir !== dir)) continue;
      const entryDirection = transfer ? edge.fromDirection : dir;
      if (!current.path.length && origin.entryDirections && (!entryDirection || !origin.entryDirections.includes(entryDirection))) continue;
      const cost = current.cost + tenths(edge.distance) * 50 + tenths(edge.toll);
      const key = keyOf(edge.to, dir, transfer);
      if (cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key, cost);
      pending.push({ id: edge.to, dir, transferred: transfer, cost, path: [...current.path, edge] });
    }
  }
  return null;
}

export type EtcEstimateOptions = { sameDay?: boolean; eTagDiscount?: boolean; useGross?: boolean; priorGross?: number };

// Normal-day small-car toll: www.freeway.gov.tw/etc/QADetail.aspx?QID=36.
export function estimateEtcToll(outbound: EtcRoute, inbound?: EtcRoute | null, options: EtcEstimateOptions = {}): number {
  const { sameDay = true, eTagDiscount = true, useGross = false, priorGross = 0 } = options;
  const outward = tenths(outbound.toll);
  const returning = tenths(inbound?.toll ?? 0);
  if (useGross) return Math.round((outward + returning) / 10);
  const already = Number.isFinite(priorGross) ? Math.max(0, tenths(priorGross)) : 0;
  const bill = (dailyTenths: number) => {
    const quarterTenths = Math.max(0, 4 * (dailyTenths - 240) - Math.max(0, dailyTenths - 2400));
    return eTagDiscount ? Math.round(quarterTenths * 9 / 400) : Math.round(quarterTenths / 40);
  };
  const firstDay = bill(already + outward + (sameDay ? returning : 0)) - bill(already);
  return firstDay + (sameDay ? 0 : bill(returning));
}
