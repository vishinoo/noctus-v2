// Shared BFS reachability check — used by both pre-execution workflow
// validation (engine/executor.js's validateConnectivity) and the Quick
// Create AI-generated workflow validator (routes/quickCreate.js's
// validateWorkflow). Same algorithm; each caller wraps it with its own
// upfront checks and error wording.
// `triggerId` may be one id or several (an app agent has a trigger per automation).
export function findDisconnectedNodes(nodes, edges, triggerId) {
  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const e of edges) {
    if (adj.has(e.from)) adj.get(e.from).push(e.to);
  }
  const reachable = new Set();
  const queue = Array.isArray(triggerId) ? [...triggerId] : [triggerId];
  while (queue.length) {
    const id = queue.shift();
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const next of adj.get(id) || []) queue.push(next);
  }
  return nodes.filter(n => !reachable.has(n.id));
}
