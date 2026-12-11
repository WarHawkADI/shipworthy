import type {
  DependencyCycle,
  GraphBlastAnalysis,
  GraphChokepoint,
  HazardShare,
  PropagationPath,
} from '../models/analytics';
import type { ReleaseContext } from '../models/evidence';
import type { Finding } from '../models/finding';
import { round2 } from '../utils/text';
import { componentNamesInScope } from './findings';
import { jcsSha256 } from './transparency';

/**
 * Deterministic multi-hop blast-radius graph intelligence.
 *
 * Grounded in:
 *  - Tarjan (1972): O(V+E) strongly connected components (circular blocking detection & DAG condensation)
 *  - MacCormack et al. (2006) & Baldwin et al. (2014): Propagation Cost (transitive closure density)
 *  - Kempe–Kleinberg–Tardos (2003), Chen et al. (2010 MIA), Fortuin–Kasteleyn–Ginibre (1971):
 *    Leaky Noisy-OR topological upper bound + log-free max-product Dijkstra lower bound [L, U]
 *  - Lengauer–Tarjan (1979) / Hopcroft–Tarjan (1973): structural chokepoints & dominator reach
 *  - Hassan (ICSE 2009) & Abreu et al. (ICSE-SEIP 2025): change dispersion entropy & Gini-Simpson
 *  - Avelino et al. (ICPC 2016) & Piccolo et al. (ASONAM 2024): release bus factor
 *  - Cataldo & Herbsleb (TSE 2013) & Mauerer et al. (TSE 2022): cross-team coordination diagnostic
 */

type NodeKind = 'release' | 'component' | 'issue' | 'blocker' | 'vulnerability' | 'deployment' | 'build' | 'pull-request';

interface GraphNode {
  id: string;
  key: string;
  kind: NodeKind;
  label: string;
  /** Ordinal intrinsic failure prior λ_v ∈ [0, 1] (not a calibrated empirical frequency). */
  leak: number;
}

interface GraphEdge {
  from: string;
  to: string;
  /** Ordinal transmission prior w_uv ∈ (0, 1]. */
  weight: number;
  relation: string;
}

const QUANTIZE_LOG = 10_000;
const MAX_PROPAGATION_NODES = 250;
const MAX_CHOKEPOINT_CANDIDATES = 40;

const PRIOR_NOTE =
  'Cascade interval [L, U] uses fixed ordinal policy priors (not calibrated incident frequencies): L is the single strongest propagation path (max-product Dijkstra) and U is the leaky Noisy-OR upper bound under positive association.';

function projectOfKey(issueKey: string): string {
  const idx = issueKey.indexOf('-');
  return idx > 0 ? issueKey.slice(0, idx).toUpperCase() : issueKey.toUpperCase();
}

/** Iterative Tarjan SCC in O(V + E), deterministic over sorted node IDs. */
export function tarjanScc(nodeIds: string[], adj: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];
  let currentIndex = 0;

  interface Frame {
    node: string;
    neighbors: string[];
    nextIdx: number;
  }

  for (const root of [...nodeIds].sort()) {
    if (index.has(root)) continue;
    const callStack: Frame[] = [{ node: root, neighbors: [...(adj.get(root) ?? [])].sort(), nextIdx: 0 }];
    index.set(root, currentIndex);
    lowlink.set(root, currentIndex);
    currentIndex += 1;
    stack.push(root);
    onStack.add(root);

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1]!;
      if (frame.nextIdx < frame.neighbors.length) {
        const next = frame.neighbors[frame.nextIdx] as string;
        frame.nextIdx += 1;
        if (!index.has(next)) {
          index.set(next, currentIndex);
          lowlink.set(next, currentIndex);
          currentIndex += 1;
          stack.push(next);
          onStack.add(next);
          callStack.push({ node: next, neighbors: [...(adj.get(next) ?? [])].sort(), nextIdx: 0 });
        } else if (onStack.has(next)) {
          lowlink.set(frame.node, Math.min(lowlink.get(frame.node)!, index.get(next)!));
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1]!.node;
          lowlink.set(parent, Math.min(lowlink.get(parent)!, lowlink.get(frame.node)!));
        }
        if (lowlink.get(frame.node) === index.get(frame.node)) {
          const scc: string[] = [];
          for (;;) {
            const w = stack.pop() as string;
            onStack.delete(w);
            scc.push(w);
            if (w === frame.node) break;
          }
          sccs.push(scc.sort());
        }
      }
    }
  }
  return sccs;
}

/** Find one shortest directed cycle witness inside a cyclic SCC via BFS. */
function shortestWitnessCycle(scc: string[], adj: Map<string, string[]>): string[] {
  const members = new Set(scc);
  const start = scc[0] as string;
  if ((adj.get(start) ?? []).includes(start)) return [start, start];

  const parent = new Map<string, string>();
  const queue: string[] = [];
  for (const next of [...(adj.get(start) ?? [])].sort()) {
    if (!members.has(next)) continue;
    if (next === start) return [start, start];
    parent.set(next, start);
    queue.push(next);
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++] as string;
    for (const next of [...(adj.get(cur) ?? [])].sort()) {
      if (!members.has(next)) continue;
      if (next === start) {
        const path = [start];
        let step: string | undefined = cur;
        const back: string[] = [];
        while (step && step !== start) {
          back.push(step);
          step = parent.get(step);
        }
        back.reverse();
        return [...path, ...back, start];
      }
      if (!parent.has(next)) {
        parent.set(next, cur);
        queue.push(next);
      }
    }
  }
  return [...scc, start];
}

/** Detect circular blocking dependencies in `context.dependencies` (open links only). */
export function detectDependencyCycles(context: ReleaseContext): DependencyCycle[] {
  const open = context.dependencies.filter((d) => d.blockerStatusCategory !== 'done');
  const nodeSet = new Set<string>();
  const adj = new Map<string, string[]>();
  for (const d of open) {
    nodeSet.add(d.blockerKey);
    nodeSet.add(d.blockedKey);
    const list = adj.get(d.blockerKey) ?? [];
    if (!list.includes(d.blockedKey)) list.push(d.blockedKey);
    adj.set(d.blockerKey, list);
  }
  const sccs = tarjanScc([...nodeSet], adj);
  const cycles: DependencyCycle[] = [];
  for (const scc of sccs) {
    const isSelfLoop = scc.length === 1 && (adj.get(scc[0]!) ?? []).includes(scc[0]!);
    if (scc.length > 1 || isSelfLoop) {
      cycles.push({ nodes: scc, witnessCycle: shortestWitnessCycle(scc, adj) });
    }
  }
  return cycles.sort((a, b) => (a.nodes[0] ?? '').localeCompare(b.nodes[0] ?? ''));
}

/** Longest open blocking-chain depth reaching any release work item on the condensed dependency DAG. */
function computeMaxDependencyDepth(context: ReleaseContext): number {
  const open = context.dependencies.filter((d) => d.blockerStatusCategory !== 'done');
  if (open.length === 0) return 0;
  const releaseKeys = new Set(context.issues.map((i) => i.key));
  const nodes = new Set<string>();
  const adj = new Map<string, string[]>();
  for (const d of open) {
    nodes.add(d.blockerKey);
    nodes.add(d.blockedKey);
    const list = adj.get(d.blockerKey) ?? [];
    if (!list.includes(d.blockedKey)) list.push(d.blockedKey);
    adj.set(d.blockerKey, list);
  }
  const sccs = tarjanScc([...nodes], adj);
  const nodeToScc = new Map<string, number>();
  sccs.forEach((scc, idx) => scc.forEach((n) => nodeToScc.set(n, idx)));

  const dagAdj = new Map<number, Set<number>>();
  const indeg = new Array<number>(sccs.length).fill(0);
  for (const [u, outs] of adj) {
    const su = nodeToScc.get(u)!;
    for (const v of outs) {
      const sv = nodeToScc.get(v)!;
      if (su === sv) continue;
      const set = dagAdj.get(su) ?? new Set<number>();
      if (!set.has(sv)) {
        set.add(sv);
        indeg[sv] = (indeg[sv] ?? 0) + 1;
      }
      dagAdj.set(su, set);
    }
  }

  // Kahn's topological order on condensation DAG
  const queue: number[] = [];
  const depth = new Array<number>(sccs.length).fill(0);
  for (let i = 0; i < sccs.length; i++) {
    if (indeg[i] === 0) queue.push(i);
  }
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++] as number;
    for (const v of dagAdj.get(u) ?? []) {
      const candidate = (depth[u] ?? 0) + 1;
      if (candidate > (depth[v] ?? 0)) depth[v] = candidate;
      indeg[v] = (indeg[v] ?? 1) - 1;
      if (indeg[v] === 0) queue.push(v);
    }
  }

  let maxDepth = 0;
  for (let i = 0; i < sccs.length; i++) {
    const touchesRelease = sccs[i]!.some((k) => releaseKeys.has(k));
    if (!touchesRelease) continue;
    // A cyclic SCC containing a release issue has at least depth 1 even if it has no outside predecessor.
    const ownCycle = sccs[i]!.length > 1 || (adj.get(sccs[i]![0]!) ?? []).includes(sccs[i]![0]!);
    maxDepth = Math.max(maxDepth, depth[i] ?? 0, ownCycle ? 1 : 0);
  }
  return maxDepth;
}

function reachableCount(start: string, adj: Map<string, string[]>, blockedNode?: string): number {
  if (start === blockedNode) return 0;
  const visited = new Set<string>([start]);
  const queue = [start];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++] as string;
    for (const next of adj.get(cur) ?? []) {
      if (next === blockedNode || visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  return visited.size;
}

/**
 * Log-free max-product Dijkstra from target `releaseId` backwards along reversed edges:
 * computes the strongest single propagation path from every node `u` to `releaseId`.
 */
function maxProductToRelease(
  releaseId: string,
  nodeIds: string[],
  revEdges: Map<string, Array<{ from: string; weight: number }>>,
): { bestProb: Map<string, number>; nextHop: Map<string, string> } {
  const best = new Map<string, number>();
  const nextHop = new Map<string, string>();
  const visited = new Set<string>();
  best.set(releaseId, 1);

  for (let step = 0; step < nodeIds.length; step++) {
    let bestNode: string | undefined;
    let bestVal = -1;
    for (const [id, val] of best) {
      if (visited.has(id)) continue;
      if (val > bestVal || (val === bestVal && bestNode !== undefined && id < bestNode)) {
        bestVal = val;
        bestNode = id;
      }
    }
    if (!bestNode || bestVal <= 0) break;
    visited.add(bestNode);

    for (const edge of revEdges.get(bestNode) ?? []) {
      const candidate = bestVal * edge.weight;
      const current = best.get(edge.from) ?? 0;
      if (candidate > current + 1e-12 || (Math.abs(candidate - current) <= 1e-12 && bestNode < (nextHop.get(edge.from) ?? ''))) {
        best.set(edge.from, candidate);
        nextHop.set(edge.from, bestNode);
      }
    }
  }
  return { bestProb: best, nextHop };
}

function reconstructPath(start: string, releaseId: string, nextHop: Map<string, string>, nodes: Map<string, GraphNode>): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  let cur: string | undefined = start;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    labels.push(nodes.get(cur)?.key ?? cur);
    if (cur === releaseId) break;
    cur = nextHop.get(cur);
  }
  return labels;
}

function computeDispersion(context: ReleaseContext): GraphBlastAnalysis['dispersion'] {
  const counts = new Map<string, number>();
  for (const issue of context.issues) {
    for (const comp of issue.components) {
      counts.set(comp, (counts.get(comp) ?? 0) + 1);
    }
  }
  const k = counts.size;
  const total = [...counts.values()].reduce((s, v) => s + v, 0);
  if (k <= 1 || total === 0) {
    return { componentCount: k, shannonEntropy: 0, giniSimpson: 0, label: 'concentrated' };
  }
  let rawH = 0;
  let sumSq = 0;
  for (const count of counts.values()) {
    const p = count / total;
    sumSq += p * p;
    if (p > 0) rawH -= p * Math.log2(p);
  }
  // Quantize log-derived entropy to 1e-4 to neutralize cross-engine Math.log2 approximation drift.
  const shannonEntropy = Math.round((rawH / Math.log2(k)) * QUANTIZE_LOG) / QUANTIZE_LOG;
  const giniSimpson = Math.round((1 - sumSq) * QUANTIZE_LOG) / QUANTIZE_LOG;
  const label: GraphBlastAnalysis['dispersion']['label'] =
    giniSimpson < 0.45 ? 'concentrated' : giniSimpson <= 0.72 ? 'moderate' : 'scattered';
  return { componentCount: k, shannonEntropy, giniSimpson, label };
}

/**
 * Release Bus Factor (Avelino et al., ICPC 2016 greedy truck-factor formulation):
 * bipartite graph of people (assignees, PR authors, blocker owners, component owners)
 * to active release risk items (unfinished work items, open blockers, open PRs, components).
 */
function computeBusFactor(context: ReleaseContext): GraphBlastAnalysis['busFactor'] {
  const itemOwners = new Map<string, Set<string>>();
  const addOwner = (itemId: string, person: string | undefined) => {
    const clean = person?.trim();
    if (!clean) return;
    const set = itemOwners.get(itemId) ?? new Set<string>();
    set.add(clean);
    itemOwners.set(itemId, set);
  };

  for (const issue of context.issues) {
    if (issue.statusCategory !== 'done') addOwner(`issue:${issue.key}`, issue.assigneeName);
  }
  for (const dep of context.dependencies) {
    if (dep.blockerStatusCategory !== 'done') addOwner(`blocker:${dep.blockerKey}`, dep.blockerAssigneeName);
  }
  for (const pr of context.pullRequests) {
    if (pr.status === 'OPEN' || pr.status === 'DRAFT') addOwner(`pr:${pr.id}`, pr.author);
  }
  for (const comp of context.components) {
    addOwner(`comp:${comp.name}`, comp.ownerName);
  }

  const totalItems = itemOwners.size;
  if (totalItems === 0) {
    return {
      value: 0,
      atRisk: false,
      keyPeople: [],
      note: 'No assigned owners on active work items, blockers or components.',
    };
  }

  const personItems = new Map<string, Set<string>>();
  for (const [itemId, owners] of itemOwners) {
    for (const person of owners) {
      const set = personItems.get(person) ?? new Set<string>();
      set.add(itemId);
      personItems.set(person, set);
    }
  }

  const keyPeople = [...personItems.entries()]
    .map(([name, set]) => ({
      name,
      coveredItems: set.size,
      sharePercent: Math.round((set.size / totalItems) * 100),
    }))
    .sort((a, b) => b.coveredItems - a.coveredItems || a.name.localeCompare(b.name));

  // Greedy Avelino truck factor: remove top remaining owner until < 50% of active items stay covered.
  const removed = new Set<string>();
  const remainingCovered = () => {
    let count = 0;
    for (const owners of itemOwners.values()) {
      for (const p of owners) {
        if (!removed.has(p)) {
          count += 1;
          break;
        }
      }
    }
    return count;
  };

  const threshold = totalItems * 0.5;
  while (remainingCovered() >= threshold && removed.size < personItems.size) {
    let bestPerson: string | undefined;
    let bestDrop = -1;
    for (const person of [...personItems.keys()].sort()) {
      if (removed.has(person)) continue;
      // Count items where `person` is the ONLY remaining owner.
      let sole = 0;
      let covered = 0;
      for (const itemId of personItems.get(person)!) {
        const owners = itemOwners.get(itemId)!;
        const alive = [...owners].filter((p) => !removed.has(p));
        if (alive.length > 0) covered += 1;
        if (alive.length === 1 && alive[0] === person) sole += 1;
      }
      const score = sole * 1000 + covered;
      if (score > bestDrop) {
        bestDrop = score;
        bestPerson = person;
      }
    }
    if (!bestPerson) break;
    removed.add(bestPerson);
  }

  const value = removed.size;
  const atRisk = totalItems >= 2 && value <= 1;
  const topNames = keyPeople
    .slice(0, Math.max(1, value))
    .map((p) => `${p.name} (${p.sharePercent}%)`)
    .join(', ');
  const note = atRisk
    ? `Single-person bottleneck: ${topNames} covers at least half of active release ownership (${totalItems} active items/components).`
    : `Bus factor ${value}: removing ${value} owner${value === 1 ? '' : 's'} (${topNames}) leaves over half of active release ownership uncovered.`;

  return { value, atRisk, keyPeople: keyPeople.slice(0, 5), note };
}

export function analyzeReleaseGraph(context: ReleaseContext, findings: Finding[]): GraphBlastAnalysis {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const edgeKeys = new Set<string>();

  const addNode = (node: GraphNode) => {
    const existing = nodes.get(node.id);
    if (!existing) nodes.set(node.id, node);
    else if (node.leak > existing.leak) nodes.set(node.id, { ...existing, leak: node.leak });
  };
  const addEdge = (from: string, to: string, weight: number, relation: string) => {
    if (from === to) return;
    const key = `${from}->${to}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from, to, weight, relation });
  };

  const releaseId = `release:${context.release.id}`;
  addNode({ id: releaseId, key: context.release.name, kind: 'release', label: context.release.name, leak: 0 });

  const componentNames = componentNamesInScope(context.components, context.issues);
  const compByLower = new Map(context.components.map((c) => [c.name.toLowerCase(), c]));
  for (const name of componentNames) {
    const info = compByLower.get(name.toLowerCase());
    const leak = info?.health === 'unhealthy' ? 0.65 : info?.health === 'degraded' ? 0.35 : 0;
    const toRelease = info?.health === 'unhealthy' ? 0.9 : info?.health === 'degraded' ? 0.75 : 0.65;
    const cid = `component:${name}`;
    addNode({ id: cid, key: name, kind: 'component', label: name, leak });
    addEdge(cid, releaseId, toRelease, 'ships-in');
  }

  const issueKeys = new Set(context.issues.map((i) => i.key));
  for (const issue of context.issues) {
    const iid = `issue:${issue.key}`;
    const leak = issue.statusCategory === 'done' ? 0 : 0.25;
    addNode({ id: iid, key: issue.key, kind: 'issue', label: `${issue.key}: ${issue.summary}`, leak });
    if (issue.components.length === 0) {
      addEdge(iid, releaseId, 0.65, 'in-release');
    } else {
      for (const comp of issue.components) {
        const cid = `component:${comp}`;
        if (!nodes.has(cid)) {
          addNode({ id: cid, key: comp, kind: 'component', label: comp, leak: 0 });
          addEdge(cid, releaseId, 0.65, 'ships-in');
        }
        addEdge(iid, cid, 0.75, 'modifies');
      }
    }
  }

  for (const dep of context.dependencies) {
    if (dep.blockerStatusCategory === 'done') continue;
    const fromId = issueKeys.has(dep.blockerKey) ? `issue:${dep.blockerKey}` : `blocker:${dep.blockerKey}`;
    const toId = issueKeys.has(dep.blockedKey) ? `issue:${dep.blockedKey}` : `blocker:${dep.blockedKey}`;
    const leak = dep.kind === 'blocks' ? 0.75 : 0.5;
    const weight = dep.kind === 'blocks' ? 0.85 : 0.65;
    addNode({
      id: fromId,
      key: dep.blockerKey,
      kind: issueKeys.has(dep.blockerKey) ? 'issue' : 'blocker',
      label: `${dep.blockerKey}: ${dep.blockerSummary}`,
      leak,
    });
    if (!nodes.has(toId)) {
      addNode({ id: toId, key: dep.blockedKey, kind: 'blocker', label: dep.blockedKey, leak: 0.4 });
    }
    addEdge(fromId, toId, weight, dep.kind);
  }

  const vulnWeight: Record<string, number> = { critical: 0.9, high: 0.65, medium: 0.35, low: 0.15 };
  for (const vuln of context.vulnerabilities) {
    if (vuln.status === 'CLOSED') continue;
    const key = vuln.identifier ?? vuln.id;
    const vid = `vuln:${key}`;
    const w = vulnWeight[vuln.severity] ?? 0.35;
    addNode({ id: vid, key, kind: 'vulnerability', label: `${key}: ${vuln.title}`, leak: w });
    let linked = false;
    for (const comp of vuln.componentNames) {
      const cid = `component:${comp}`;
      if (nodes.has(cid)) {
        addEdge(vid, cid, w, 'affects-component');
        linked = true;
      }
    }
    for (const ik of vuln.issueKeys) {
      const iid = `issue:${ik}`;
      if (nodes.has(iid)) {
        addEdge(vid, iid, w, 'linked-issue');
        linked = true;
      }
    }
    if (!linked) addEdge(vid, releaseId, w, 'affects-release');
  }

  for (const pr of context.pullRequests) {
    if (pr.status !== 'OPEN' && pr.status !== 'DRAFT') continue;
    const pid = `pr:${pr.id}`;
    const w = pr.status === 'DRAFT' ? 0.6 : 0.45;
    addNode({ id: pid, key: `PR ${pr.id}`, kind: 'pull-request', label: pr.title, leak: w });
    let linked = false;
    for (const ik of pr.issueKeys) {
      const iid = `issue:${ik}`;
      if (nodes.has(iid)) {
        addEdge(pid, iid, 0.55, 'unmerged-code');
        linked = true;
      }
    }
    if (!linked) addEdge(pid, releaseId, 0.5, 'unmerged-code');
  }

  for (const f of findings) {
    if (f.kind === 'failed_deployment' && f.entities[0]) {
      const did = `deploy:${f.entities[0].key}`;
      const w = f.severity === 'critical' ? 0.9 : 0.5;
      addNode({ id: did, key: f.entities[0].label, kind: 'deployment', label: f.title, leak: w });
      let linked = false;
      for (const ik of f.relatedIssueKeys) {
        const iid = `issue:${ik}`;
        if (nodes.has(iid)) {
          addEdge(did, iid, w, 'failed-deployment');
          linked = true;
        }
      }
      if (!linked) addEdge(did, releaseId, w, 'failed-deployment');
    } else if (f.kind === 'failed_build' && f.entities[0]) {
      const bid = `build:${f.entities[0].key}`;
      addNode({ id: bid, key: f.entities[0].label, kind: 'build', label: f.title, leak: 0.55 });
      let linked = false;
      for (const ik of f.relatedIssueKeys) {
        const iid = `issue:${ik}`;
        if (nodes.has(iid)) {
          addEdge(bid, iid, 0.55, 'failed-build');
          linked = true;
        }
      }
      if (!linked) addEdge(bid, releaseId, 0.55, 'failed-build');
    }
  }

  const nodeIds = [...nodes.keys()].sort();
  const adj = new Map<string, string[]>();
  const edgeListByFrom = new Map<string, GraphEdge[]>();
  const revEdges = new Map<string, Array<{ from: string; weight: number }>>();
  for (const e of edges) {
    const out = adj.get(e.from) ?? [];
    out.push(e.to);
    adj.set(e.from, out);
    const elist = edgeListByFrom.get(e.from) ?? [];
    elist.push(e);
    edgeListByFrom.set(e.from, elist);
    const rev = revEdges.get(e.to) ?? [];
    rev.push({ from: e.from, weight: e.weight });
    revEdges.set(e.to, rev);
  }

  // 1. Tarjan SCC & circular blocking cycles
  const cycles = detectDependencyCycles(context);
  const maxDependencyDepth = computeMaxDependencyDepth(context);

  // 2. MacCormack / Baldwin Propagation Cost over structural nodes (capped for huge graphs)
  const structuralIds = nodeIds.slice(0, MAX_PROPAGATION_NODES);
  let reachablePairs = 0;
  for (const id of structuralIds) {
    reachablePairs += reachableCount(id, adj);
  }
  const propagationCost =
    structuralIds.length > 0 ? Math.round((reachablePairs / (structuralIds.length * structuralIds.length)) * 1000) / 1000 : 0;

  // 3. Leaky Noisy-OR topological cascade on SCC-condensed impact graph (FKG upper bound)
  const impactSccs = tarjanScc(nodeIds, adj);
  const nodeToScc = new Map<string, number>();
  impactSccs.forEach((scc, idx) => scc.forEach((id) => nodeToScc.set(id, idx)));

  const sccLeak = impactSccs.map((scc) => {
    let safe = 1;
    for (const id of scc) safe *= 1 - (nodes.get(id)?.leak ?? 0);
    return 1 - safe;
  });

  const sccParents = new Map<number, Map<number, number>>();
  const sccChildren = new Map<number, Set<number>>();
  const sccIndeg = new Array<number>(impactSccs.length).fill(0);
  for (const e of edges) {
    const u = nodeToScc.get(e.from)!;
    const v = nodeToScc.get(e.to)!;
    if (u === v) continue;
    const pmap = sccParents.get(v) ?? new Map<number, number>();
    const prevW = pmap.get(u) ?? 0;
    // Combine parallel cross-SCC edges via noisy-OR
    pmap.set(u, 1 - (1 - prevW) * (1 - e.weight));
    sccParents.set(v, pmap);
    const cset = sccChildren.get(u) ?? new Set<number>();
    if (!cset.has(v)) {
      cset.add(v);
      sccIndeg[v] = (sccIndeg[v] ?? 0) + 1;
    }
    sccChildren.set(u, cset);
  }

  const topoQueue: number[] = [];
  for (let i = 0; i < impactSccs.length; i++) if (sccIndeg[i] === 0) topoQueue.push(i);
  const pHat = new Array<number>(impactSccs.length).fill(0);
  let tHead = 0;
  while (tHead < topoQueue.length) {
    const idx = topoQueue[tHead++] as number;
    let safe = 1 - (sccLeak[idx] ?? 0);
    for (const [parentIdx, w] of sccParents.get(idx) ?? []) {
      safe *= 1 - w * (pHat[parentIdx] ?? 0);
    }
    pHat[idx] = 1 - safe;
    for (const child of sccChildren.get(idx) ?? []) {
      sccIndeg[child] = (sccIndeg[child] ?? 1) - 1;
      if (sccIndeg[child] === 0) topoQueue.push(child);
    }
  }
  const releaseScc = nodeToScc.get(releaseId)!;
  const upperBound = round2(Math.min(1, Math.max(0, pHat[releaseScc] ?? 0)));

  // 4. Max-product Dijkstra lower bound + top-k propagation paths + additive hazard shares
  const { bestProb, nextHop } = maxProductToRelease(releaseId, nodeIds, revEdges);
  const sourceContributions: Array<{ node: GraphNode; prob: number; path: string[] }> = [];
  for (const id of nodeIds) {
    const node = nodes.get(id)!;
    if (node.leak <= 0 || id === releaseId) continue;
    const pathFactor = bestProb.get(id) ?? 0;
    const prob = node.leak * pathFactor;
    if (prob > 0) {
      sourceContributions.push({
        node,
        prob,
        path: reconstructPath(id, releaseId, nextHop, nodes),
      });
    }
  }
  sourceContributions.sort((a, b) => b.prob - a.prob || a.node.id.localeCompare(b.node.id));
  const rawLower = sourceContributions[0]?.prob ?? 0;
  // Guarantee L <= U mathematically (protect against tiny floating rounding differences)
  const lowerBound = round2(Math.min(upperBound, Math.max(0, rawLower)));

  const topPaths: PropagationPath[] = sourceContributions.slice(0, 5).map((entry) => ({
    path: entry.path,
    probability: round2(entry.prob),
    sourceLabel: entry.node.label,
    explanation: `${entry.path.join(' → ')} (prior cascade strength ${Math.round(entry.prob * 100)}%)`,
  }));

  // Log-free additive hazard share decomposition (exact proportional hazard share q / Σq for deterministic ranking)
  const totalHazard = sourceContributions.reduce((sum, entry) => sum + entry.prob, 0);
  const hazardShares: HazardShare[] = sourceContributions.slice(0, 6).map((entry) => ({
    sourceKey: entry.node.key,
    sourceType: entry.node.kind as HazardShare['sourceType'],
    label: entry.node.label,
    sharePercent: totalHazard > 0 ? Math.round((entry.prob / totalHazard) * 100) : 0,
  }));

  // 5. Structural chokepoints / dominators (exact removal impact on release work items)
  const releaseIssueIds = context.issues.map((i) => `issue:${i.key}`);
  const baseConnectedToRelease = new Set<string>();
  for (const iid of releaseIssueIds) {
    if (bestProb.has(iid)) baseConnectedToRelease.add(iid);
  }
  const candidateNodes = nodeIds
    .map((id) => nodes.get(id)!)
    .filter((n) => n.kind === 'blocker' || n.kind === 'component' || n.kind === 'issue')
    .slice(0, MAX_CHOKEPOINT_CANDIDATES);

  const chokepoints: GraphChokepoint[] = [];
  for (const cand of candidateNodes) {
    // Count how many release issues either (a) are downstream of this blocker/issue or (b) lose their path to release if this component/issue is removed.
    const reach = reachableCount(cand.id, adj) - 1;
    let dominated = 0;
    if (cand.kind === 'component') {
      for (const iid of baseConnectedToRelease) {
        // Check if iid can still reach releaseId without cand.id
        const visited = new Set<string>([iid]);
        const q = [iid];
        let reaches = false;
        for (let h = 0; h < q.length; h++) {
          const cur = q[h] as string;
          if (cur === releaseId) {
            reaches = true;
            break;
          }
          for (const next of adj.get(cur) ?? []) {
            if (next === cand.id || visited.has(next)) continue;
            visited.add(next);
            q.push(next);
          }
        }
        if (!reaches) dominated += 1;
      }
    } else {
      // For blockers and issues: how many distinct release work items are downstream of this node in the dependency graph
      const visited = new Set<string>([cand.id]);
      const q = [cand.id];
      for (let h = 0; h < q.length; h++) {
        const cur = q[h] as string;
        for (const e of edgeListByFrom.get(cur) ?? []) {
          if ((e.relation === 'blocks' || e.relation === 'depends-on') && !visited.has(e.to)) {
            visited.add(e.to);
            q.push(e.to);
            if (e.to.startsWith('issue:')) dominated += 1;
          }
        }
      }
    }
    if (dominated > 0) {
      const reason =
        cand.kind === 'component'
          ? `Dominates ${dominated} release work item${dominated === 1 ? '' : 's'} — sole deployment path to ${context.release.name}.`
          : `Blocks ${dominated} downstream release work item${dominated === 1 ? '' : 's'} (total reach ${reach}).`;
      chokepoints.push({
        key: cand.key,
        type: cand.kind as GraphChokepoint['type'],
        label: cand.label,
        dominatedWorkItems: dominated,
        totalImpactReach: reach,
        reason,
      });
    }
  }
  chokepoints.sort((a, b) => b.dominatedWorkItems - a.dominatedWorkItems || b.totalImpactReach - a.totalImpactReach || a.key.localeCompare(b.key));

  // 6. Socio-technical diagnostics
  const dispersion = computeDispersion(context);
  const busFactor = computeBusFactor(context);

  const issueByKey = new Map(context.issues.map((i) => [i.key, i]));
  const coordinationFlags: GraphBlastAnalysis['coordinationFlags'] = [];
  for (const dep of context.dependencies) {
    if (dep.blockerStatusCategory === 'done') continue;
    const blockerProject = projectOfKey(dep.blockerKey);
    const blockedProject = projectOfKey(dep.blockedKey);
    if (blockerProject !== blockedProject) {
      const blockedOwner = issueByKey.get(dep.blockedKey)?.assigneeName;
      coordinationFlags.push({
        blockerKey: dep.blockerKey,
        blockedKey: dep.blockedKey,
        blockerProject,
        blockedProject,
        blockerOwner: dep.blockerAssigneeName,
        blockedOwner,
        reason: `Cross-project blocking edge (${blockerProject} → ${blockedProject}): requires inter-team coordination before shipping (diagnostic flag, not a separate score penalty).`,
      });
    }
  }
  coordinationFlags.sort((a, b) => a.blockerKey.localeCompare(b.blockerKey) || a.blockedKey.localeCompare(b.blockedKey));

  const digestInput = {
    nodeCount: nodes.size,
    edgeCount: edges.length,
    maxDependencyDepth,
    propagationCost,
    cycles,
    cascade: [lowerBound, upperBound],
    chokepoints: chokepoints.slice(0, 6).map((c) => [c.key, c.dominatedWorkItems]),
  };
  const graphDigest = jcsSha256(digestInput).slice(0, 16);

  return {
    nodeCount: nodes.size,
    edgeCount: edges.length,
    maxDependencyDepth,
    propagationCost,
    cycles,
    cascadeRisk: {
      lowerBound,
      upperBound,
      priorNote: PRIOR_NOTE,
      topPaths,
      hazardShares,
    },
    chokepoints: chokepoints.slice(0, 6),
    dispersion,
    busFactor,
    coordinationFlags: coordinationFlags.slice(0, 15),
    graphDigest,
  };
}
