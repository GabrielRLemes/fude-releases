// Desenho de fios com pontos de dobra (puro, sem React). Cada ponto e um "no de passagem": o fio passa por ele
// na horizontal, como nos reroutes de editores de nodes. Cada trecho (origem -> p1 -> ... -> destino) segue a
// forma escolhida nas preferencias. Sem pontos, o Canvas usa os caminhos do proprio React Flow.

export type Pt = { x: number; y: number };
export type EdgeShapeName = 'smoothstep' | 'step' | 'bezier' | 'straight';

const BEND_RADIUS = 8;

/** vertices de um trecho A -> B (sem curvas): degrau H-V-H pelo meio, ou reta */
function legVertices(shape: EdgeShapeName, a: Pt, b: Pt): Pt[] {
  if (shape === 'straight') return [a, b];
  if (shape === 'bezier') return sampleBezier(a, b, 16);
  if (a.y === b.y) return [a, b];
  const mx = (a.x + b.x) / 2;
  return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
}

function bezierCtrl(a: Pt, b: Pt): [Pt, Pt] {
  const dx = Math.max(Math.abs(b.x - a.x) / 2, 30);
  return [
    { x: a.x + dx, y: a.y },
    { x: b.x - dx, y: b.y },
  ];
}

function sampleBezier(a: Pt, b: Pt, n: number): Pt[] {
  const [c1, c2] = bezierCtrl(a, b);
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push({
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
    });
  }
  return out;
}

const f = (n: number) => Math.round(n * 100) / 100;

/** polilinha com cantos arredondados (raio limitado a metade dos segmentos vizinhos) */
function roundedPolyline(v: Pt[], radius: number): string {
  const pts = v.filter((p, i) => i === 0 || p.x !== v[i - 1]!.x || p.y !== v[i - 1]!.y);
  if (pts.length < 2) return `M ${f(pts[0]?.x ?? 0)} ${f(pts[0]?.y ?? 0)}`;
  let d = `M ${f(pts[0]!.x)} ${f(pts[0]!.y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1]!;
    const p = pts[i]!;
    const p1 = pts[i + 1]!;
    const l0 = Math.hypot(p.x - p0.x, p.y - p0.y);
    const l1 = Math.hypot(p1.x - p.x, p1.y - p.y);
    const r = Math.min(radius, l0 / 2, l1 / 2);
    if (r <= 0.01) {
      d += ` L ${f(p.x)} ${f(p.y)}`;
      continue;
    }
    const s = { x: p.x + ((p0.x - p.x) / l0) * r, y: p.y + ((p0.y - p.y) / l0) * r };
    const e = { x: p.x + ((p1.x - p.x) / l1) * r, y: p.y + ((p1.y - p.y) / l1) * r };
    d += ` L ${f(s.x)} ${f(s.y)} Q ${f(p.x)} ${f(p.y)} ${f(e.x)} ${f(e.y)}`;
  }
  const last = pts[pts.length - 1]!;
  return `${d} L ${f(last.x)} ${f(last.y)}`;
}

/** ponto na metade do comprimento da polilinha (para o rotulo do fio) */
function midOf(v: Pt[]): Pt {
  let total = 0;
  for (let i = 1; i < v.length; i++) total += Math.hypot(v[i]!.x - v[i - 1]!.x, v[i]!.y - v[i - 1]!.y);
  let half = total / 2;
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1]!;
    const b = v[i]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l >= half && l > 0) return { x: a.x + ((b.x - a.x) * half) / l, y: a.y + ((b.y - a.y) * half) / l };
    half -= l;
  }
  return v[0] ?? { x: 0, y: 0 };
}

/** caminho SVG do fio que passa por `points`, e o meio (para rotulo) */
export function routedPath(shape: EdgeShapeName, src: Pt, dst: Pt, points: Pt[]): { d: string; mid: Pt } {
  const chain = [src, ...points, dst];
  if (shape === 'bezier') {
    let d = `M ${f(src.x)} ${f(src.y)}`;
    const all: Pt[] = [];
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1]!;
      const b = chain[i]!;
      const [c1, c2] = bezierCtrl(a, b);
      d += ` C ${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(b.x)} ${f(b.y)}`;
      all.push(...sampleBezier(a, b, 16));
    }
    return { d, mid: midOf(all) };
  }
  const v: Pt[] = [src];
  for (let i = 1; i < chain.length; i++) v.push(...legVertices(shape, chain[i - 1]!, chain[i]!).slice(1));
  const radius = shape === 'smoothstep' ? BEND_RADIUS : 0;
  return { d: roundedPolyline(v, radius), mid: midOf(v) };
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** em que posicao da lista de pontos um novo ponto clicado em `p` deve entrar (trecho mais proximo) */
export function insertIndex(shape: EdgeShapeName, src: Pt, dst: Pt, points: Pt[], p: Pt): number {
  const chain = [src, ...points, dst];
  let best = 0;
  let bestD = Infinity;
  for (let i = 1; i < chain.length; i++) {
    const v = legVertices(shape, chain[i - 1]!, chain[i]!);
    for (let k = 1; k < v.length; k++) {
      const d = distToSegment(p, v[k - 1]!, v[k]!);
      if (d < bestD) {
        bestD = d;
        best = i - 1;
      }
    }
  }
  return best;
}
