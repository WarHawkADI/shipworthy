import type { Finding, ReleaseAssessment, Severity } from '../types';
import { attributeIssueRisk } from './shared';

/*
 * Deterministic layout for the blast-radius map: the release in the centre,
 * impacted components on the inner ring, work items on the middle ring (grouped
 * by component) and open blockers from outside the release on the outer ring.
 * Rings are ellipses so the map uses the full width of the page.
 */

export const MAP_WIDTH = 960;
export const MAP_HEIGHT = 560;
/** Extra room on both sides of the drawing area so outer-ring labels (anchored outwards) are never clipped. */
export const MAP_LABEL_MARGIN = 90;
const CX = MAP_WIDTH / 2;
const CY = MAP_HEIGHT / 2;
export const MAP_RINGS = {
  component: { rx: 175, ry: 98 },
  issue: { rx: 330, ry: 188 },
  blocker: { rx: 425, ry: 244 },
} as const;
/** Work items drawn at most; the rest are summarised. Highest risk first. */
export const MAX_MAP_ISSUES = 40;
const NO_COMPONENT = '(no component)';

type Ring = (typeof MAP_RINGS)[keyof typeof MAP_RINGS];
export type Anchor = 'start' | 'middle' | 'end';

interface Placed {
  x: number;
  y: number;
  labelX: number;
  labelY: number;
  anchor: Anchor;
}

export interface MapComponent extends Placed {
  name: string;
  health: string;
  owner?: string;
  openRisks: number;
  issueCount: number;
  placeholder: boolean;
}

export interface MapIssue extends Placed {
  key: string;
  summary?: string;
  status?: string;
  done: boolean;
  risk: number;
  /** Worst severity among the findings involving this work item. */
  severity?: Severity;
  component: string;
  radius: number;
  pullRequests: number;
  vulnerabilities: number;
  failedDeployments: number;
  blocked: boolean;
}

export interface MapBlocker extends Placed {
  key: string;
  summary: string;
  status: string;
  owner?: string;
  targets: string[];
}

export interface MapEdge {
  id: string;
  kind: 'component' | 'issue' | 'blocker';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Node ids this edge connects, used to highlight neighbours. */
  ends: [string, string];
}

export interface BlastMap {
  components: MapComponent[];
  issues: MapIssue[];
  blockers: MapBlocker[];
  edges: MapEdge[];
  totalIssues: number;
  hiddenIssues: number;
  /** Open blockers that are not themselves part of this release. */
  externalBlockers: number;
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

function place(ring: Ring, angle: number, labelGap: number): Placed {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: CX + ring.rx * cos,
    y: CY + ring.ry * sin,
    labelX: CX + (ring.rx + labelGap) * cos,
    labelY: CY + (ring.ry + labelGap) * sin + 4,
    anchor: cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle',
  };
}

function worstSeverity(findings: Finding[]): Severity | undefined {
  let best: Severity | undefined;
  for (const f of findings) {
    if (f.severity === 'info') continue;
    if (!best || SEVERITY_ORDER.indexOf(f.severity) < SEVERITY_ORDER.indexOf(best)) best = f.severity;
  }
  return best;
}

export function layoutBlastRadius(assessment: ReleaseAssessment): BlastMap {
  const e = assessment.entities;
  const findings = assessment.findings;
  const attribution = attributeIssueRisk(assessment);
  const issueByKey = new Map(e.issues.map((i) => [i.key, i]));
  const componentInfo = new Map(e.components.map((c) => [c.name.toLowerCase(), c]));

  const componentsOf = new Map<string, string[]>();
  const addComponent = (key: string, name: string) => {
    const list = componentsOf.get(key) ?? [];
    if (!list.some((n) => n.toLowerCase() === name.toLowerCase())) list.push(name);
    componentsOf.set(key, list);
  };
  for (const i of e.issues) for (const name of i.components) addComponent(i.key, name);
  for (const c of e.components) for (const key of c.issueKeys) addComponent(key, c.name);

  const blocking = findings.filter((f) => (f.kind === 'open_blocker' || f.kind === 'open_dependency') && f.entities[0]);
  const blockerOf = (f: Finding): string => f.entities[0]?.key ?? '';
  const blockedKeys = new Set(blocking.flatMap((f) => f.relatedIssueKeys.filter((k) => k !== blockerOf(f))));
  const findingsFor = (key: string) => findings.filter((f) => f.relatedIssueKeys.includes(key));

  const risk = (key: string) => attribution.get(key) ?? 0;
  const isOpen = (key: string) => (issueByKey.get(key)?.statusCategory ?? 'new') !== 'done';
  const ranked = [...assessment.scopeIssueKeys].sort(
    (a, b) =>
      risk(b) - risk(a) ||
      Number(blockedKeys.has(b)) - Number(blockedKeys.has(a)) ||
      Number(isOpen(b)) - Number(isOpen(a)) ||
      a.localeCompare(b),
  );
  const shown = ranked.slice(0, MAX_MAP_ISSUES);
  const shownSet = new Set(shown);

  const openRisks = (name: string) =>
    findings.filter((f) => f.severity !== 'info' && f.entities.some((x) => x.type === 'component' && x.key.toLowerCase() === name.toLowerCase())).length;
  const componentNames = [...assessment.scopeComponentNames].sort((a, b) => openRisks(b) - openRisks(a) || a.localeCompare(b));
  const groups = new Map<string, string[]>(componentNames.map((name) => [name, []]));
  for (const key of shown) {
    const primary = componentNames.find((name) => (componentsOf.get(key) ?? []).some((n) => n.toLowerCase() === name.toLowerCase()));
    const group = primary ?? NO_COMPONENT;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)?.push(key);
  }
  if (groups.size === 0) groups.set(NO_COMPONENT, []);

  const weights = [...groups.values()].map((keys) => Math.max(1, keys.length));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const components: MapComponent[] = [];
  const issues: MapIssue[] = [];
  const edges: MapEdge[] = [];
  let start = -Math.PI / 2;

  [...groups.entries()].forEach(([name, keys], index) => {
    const arc = ((weights[index] ?? 1) / total) * Math.PI * 2;
    const placeholder = name === NO_COMPONENT;
    const info = componentInfo.get(name.toLowerCase());
    const component: MapComponent = {
      name: placeholder ? 'No component' : name,
      health: placeholder ? 'none' : (info?.health ?? 'unknown'),
      owner: info?.ownerName,
      openRisks: placeholder ? 0 : openRisks(name),
      issueCount: keys.length,
      placeholder,
      ...place(MAP_RINGS.component, start + arc / 2, 26),
    };
    components.push(component);
    const componentId = `component:${component.name}`;
    edges.push({ id: `edge:release:${componentId}`, kind: 'component', x1: CX, y1: CY, x2: component.x, y2: component.y, ends: ['release', componentId] });

    keys.forEach((key, j) => {
      const angle = start + (arc * (j + 0.5)) / keys.length;
      const issue = issueByKey.get(key);
      const related = findingsFor(key);
      const points = risk(key);
      const radius = 6 + Math.min(8, points / 3);
      const node: MapIssue = {
        key,
        summary: issue?.summary,
        status: issue?.status,
        done: issue?.statusCategory === 'done',
        risk: points,
        severity: worstSeverity(related),
        component: component.name,
        radius,
        pullRequests: related.filter((f) => f.kind === 'open_pull_request').length,
        vulnerabilities: related.filter((f) => f.kind === 'open_vulnerability').length,
        failedDeployments: related.filter((f) => f.kind === 'failed_deployment' || f.kind === 'failed_build').length,
        blocked: blockedKeys.has(key),
        ...place(MAP_RINGS.issue, angle, radius + 9),
      };
      issues.push(node);
      edges.push({ id: `edge:${componentId}:issue:${key}`, kind: 'issue', x1: component.x, y1: component.y, x2: node.x, y2: node.y, ends: [componentId, `issue:${key}`] });
    });
    start += arc;
  });

  const issueNode = new Map(issues.map((i) => [i.key, i]));
  const blockers: MapBlocker[] = [];
  const usedAngles: number[] = [];
  let externalBlockers = 0;
  for (const f of [...blocking].sort((a, b) => blockerOf(a).localeCompare(blockerOf(b)))) {
    const key = blockerOf(f);
    const targets = f.relatedIssueKeys.filter((k) => k !== key && shownSet.has(k));
    if (!assessment.scopeIssueKeys.includes(key)) externalBlockers += 1;
    const inRelease = issueNode.get(key);
    if (inRelease) {
      // The blocker is itself a work item of this release: connect the two work items directly.
      for (const target of targets) {
        const t = issueNode.get(target);
        if (t) edges.push({ id: `edge:blocks:${key}:${target}`, kind: 'blocker', x1: inRelease.x, y1: inRelease.y, x2: t.x, y2: t.y, ends: [`issue:${key}`, `issue:${target}`] });
      }
      continue;
    }
    if (targets.length === 0) continue;
    // Circular mean of the targets' angles, so targets on either side of ±π do not average to the opposite side.
    const angles = targets.map((t) => Math.atan2((issueNode.get(t)?.y ?? CY) - CY, ((issueNode.get(t)?.x ?? CX) - CX) / (MAP_RINGS.issue.rx / MAP_RINGS.issue.ry)));
    // A small angular offset keeps the arrow from running through the target's label.
    let angle =
      Math.atan2(
        angles.reduce((sum, a) => sum + Math.sin(a), 0),
        angles.reduce((sum, a) => sum + Math.cos(a), 0),
      ) + 0.1;
    while (usedAngles.some((a) => Math.abs(a - angle) < 0.14)) angle += 0.14;
    usedAngles.push(angle);
    const blocker = f.entities[0];
    const node: MapBlocker = {
      key,
      summary: blocker?.label ?? key,
      status: blocker?.status ?? 'Open',
      owner: f.owner,
      targets,
      ...place(MAP_RINGS.blocker, angle, 14),
    };
    blockers.push(node);
    for (const target of targets) {
      const t = issueNode.get(target);
      if (t) edges.push({ id: `edge:blocks:${key}:${target}`, kind: 'blocker', x1: node.x, y1: node.y, x2: t.x, y2: t.y, ends: [`blocker:${key}`, `issue:${target}`] });
    }
  }

  return {
    components,
    issues,
    blockers,
    edges,
    totalIssues: assessment.scopeIssueKeys.length,
    hiddenIssues: Math.max(0, assessment.scopeIssueKeys.length - shown.length),
    externalBlockers,
  };
}

export const MAP_CENTER = { x: CX, y: CY };
