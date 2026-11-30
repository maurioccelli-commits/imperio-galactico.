export type HyperlaneEdge = {
  fromSystemId: string;
  toSystemId: string;
  distance: number;
};

export type HyperlanePath = {
  distance: number;
  systems: string[];
  legDistances: number[];
};

export function findHyperlanePath(
  fromSystemId: string,
  toSystemId: string,
  directDistance: number,
  routes: HyperlaneEdge[],
  blockedEdges: Set<string> = new Set()
): HyperlanePath {
  if (fromSystemId === toSystemId) {
    return { distance: 0, systems: [fromSystemId], legDistances: [] };
  }

  const graph = new Map<string, Array<{ to: string; cost: number }>>();
  for (const route of routes) {
    if (!graph.has(route.fromSystemId)) graph.set(route.fromSystemId, []);
    if (!graph.has(route.toSystemId)) graph.set(route.toSystemId, []);
    const cost = Number(route.distance) * 0.45;
    graph.get(route.fromSystemId)!.push({ to: route.toSystemId, cost });
    graph.get(route.toSystemId)!.push({ to: route.fromSystemId, cost });
  }

  const distances = new Map<string, number>([[fromSystemId, 0]]);
  const previous = new Map<string, string>();
  const previousLegCost = new Map<string, number>();
  const pending = new Set<string>([fromSystemId]);

  while (pending.size) {
    let current: string | undefined;
    for (const id of pending) {
      if (current === undefined || (distances.get(id) ?? Infinity) < (distances.get(current) ?? Infinity)) current = id;
    }
    if (!current) break;
    pending.delete(current);

    for (const edge of graph.get(current) ?? []) {
      if (blockedEdges.has([current, edge.to].sort().join("::"))) continue;
      const candidate = (distances.get(current) ?? Infinity) + edge.cost;
      if (candidate < (distances.get(edge.to) ?? Infinity)) {
        distances.set(edge.to, candidate);
        previous.set(edge.to, current);
        previousLegCost.set(edge.to, edge.cost);
        pending.add(edge.to);
      }
    }
  }

  const routedDistance = distances.get(toSystemId);
  if (routedDistance === undefined || routedDistance >= directDistance) {
    return {
      distance: directDistance,
      systems: [fromSystemId, toSystemId],
      legDistances: [directDistance]
    };
  }

  const systems = [toSystemId];
  let cursor = toSystemId;
  while (cursor !== fromSystemId) {
    const parent = previous.get(cursor);
    if (!parent) break;
    systems.unshift(parent);
    cursor = parent;
  }

  const legDistances: number[] = [];
  for (let i = 1; i < systems.length; i++) {
    legDistances.push(previousLegCost.get(systems[i]) ?? 0);
  }
  return { distance: routedDistance, systems, legDistances };
}
