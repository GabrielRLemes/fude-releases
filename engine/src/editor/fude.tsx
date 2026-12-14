// A Fude (筆, pincel): mascote e cara do app. Arte aprovada pelo diretor em 14/12 (.dupla/arte/mascote-v2..v4).
// Estados vazios: <FudeEmpty kind=...>. Carregamento: <FudeLoading> (caderno abre 1x, depois folhas passando em loop).
// Personalidade so na abertura, nos vazios e na marca (regra 90/10); a edicao cheia fica sobria.

import { useEffect, useState, type ReactNode } from 'react';
import { BRAND } from '../brand';
import { usePrefs } from './prefs';

const byName = (glob: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(glob).map(([path, url]) => [path.replace(/^.*\/([^/]+)\.\w+$/, '$1'), url as string]));
const sorted = (glob: Record<string, unknown>) =>
  Object.entries(glob)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, url]) => url as string);

const ART = byName(import.meta.glob('../assets/fude/*.webp', { eager: true, import: 'default' }));
const INTRO = sorted(import.meta.glob('../assets/fude/loading/intro-*.webp', { eager: true, import: 'default' }));
const LOOP = sorted(import.meta.glob('../assets/fude/loading/loop-*.webp', { eager: true, import: 'default' }));

export type FudeKind =
  | 'vazio-area'
  | 'vazio-inspetor'
  | 'vazio-previa'
  | 'ok-problemas'
  | 'busca-vazia'
  | 'vazio-falas'
  | 'vazio-personagens'
  | 'vazio-arquivos'
  | 'vazio-variaveis'
  | 'gerador-offline'
  | 'erro'
  | 'sobre'
  | 'inicio-hero';

/** url da arte; sem o arquivo, cai no icone do app */
export const fudeArt = (kind: FudeKind): string | null => ART[kind] ?? BRAND.logo;

/** a Fude com a reticula de manga atras (estilo B) */
export function FudeArt({ kind, size, lines = false }: { kind: FudeKind; size?: number; lines?: boolean }) {
  const src = fudeArt(kind);
  return (
    <span className={`fude-art ${lines ? 'lines' : ''}`} style={size ? { ['--fude' as string]: `${size}px` } : undefined} aria-hidden>
      {src && <img src={src} alt="" draggable={false} />}
    </span>
  );
}

/** estado vazio: a Fude + texto (titulo curto, dica e acao opcional). Encolhe com o espaco (container query no CSS). */
export function FudeEmpty({ kind, children, size, compact = false }: { kind: FudeKind; children: ReactNode; size?: number; compact?: boolean }) {
  return (
    <div className={`fude-empty ${compact ? 'compact' : ''}`}>
      <div className="fude-empty-in">
        <FudeArt kind={kind} size={size ?? (compact ? 64 : undefined)} lines={!compact} />
        <div className="fude-empty-text">{children}</div>
      </div>
    </div>
  );
}

const FPS = 8;
const NONE: string[] = [];

/** caderno abrindo uma vez e depois folhas passando (8 fps). Reduzir animacoes = quadro parado. */
export function FudeLoading({ size = 240, intro = true }: { size?: number; intro?: boolean }) {
  const reduced = usePrefs((s) => s.reducedMotion);
  const first = intro ? INTRO : NONE;
  const [pos, setPos] = useState(0);
  useEffect(() => {
    for (const src of [...first, ...LOOP]) new Image().src = src; // pre-carrega: nada de quadro piscando em branco
  }, [first]);
  useEffect(() => {
    if (reduced || LOOP.length < 2) return;
    const t = window.setInterval(() => setPos((p) => p + 1), 1000 / FPS);
    return () => window.clearInterval(t);
  }, [reduced]);
  const frame = reduced || !LOOP.length ? (LOOP[0] ?? BRAND.logo) : pos < first.length ? first[pos] : LOOP[(pos - first.length) % LOOP.length];
  return (
    <span className="fude-loading" style={{ ['--fude' as string]: `${size}px` }} aria-hidden>
      {frame && <img src={frame} alt="" draggable={false} />}
    </span>
  );
}

/** tela de carregamento do editor */
export function BootScreen() {
  return (
    <div className="boot-screen" role="status" aria-label={`Abrindo o ${BRAND.name}`}>
      <FudeLoading size={260} />
      <h1 className="brand-title">{BRAND.name}</h1>
      <p className="boot-sub">
        abrindo o caderno<span className="dots" />
      </p>
    </div>
  );
}
