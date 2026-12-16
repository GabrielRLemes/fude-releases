// Conferencia de textos cortados: mede em fatias, guarda por conteudo e remede so o que mudou.

import { useEffect } from 'react';
import { create } from 'zustand';
import { localize } from '../../core/i18n/localize';
import { auditItems, type AuditItem } from '../../core/textAudit';
import type { GraphRef, Project } from '../../core/types';
import { useEditor } from '../store';
import { TextMeter, type Cut } from './measure';

export interface TextCut extends Cut {
  key: string;
  hash: string;
  ref: GraphRef;
  kind: AuditItem['kind'];
  page?: number;
  text: string;
}
interface AuditState {
  /** projeto ja conferido nesta sessao; null = ainda nao */
  project: string | null;
  /** idioma conferido; null = original */
  lang: string | null;
  /** medida em curso */
  busy: { done: number; total: number } | null;
  cuts: TextCut[];
  total: number;
  /** a ultima medida falhou no meio */
  failed: boolean;
}
const CLEAN: AuditState = { project: null, lang: null, busy: null, cuts: [], total: 0, failed: false };
export const useTextAudit = create<AuditState>(() => CLEAN);

/** tempo por fatia: sobra quadro para o editor responder */
const SLICE = 10;
/** conteudo -> medida. Vale enquanto o projeto esta aberto */
let known = new Map<string, Cut | null>();
let run = 0;

const sample = (i: AuditItem): string =>
  i.kind === 'choice' ? i.options.join(' / ') : i.kind === 'menu' ? i.title || i.buttons.join(' / ') : i.kind === 'card' ? i.card.title || i.card.text || i.card.subtitle : i.text;

export async function checkTexts(name: string, source: Project, lang: string | null = null): Promise<void> {
  const project = localize(source, lang);
  const mine = ++run;
  const memo = known;
  const old = () => mine !== run;
  let meter: TextMeter | null = null;
  try {
    const items = auditItems(project);
    const todo = items.filter((i) => !memo.has(i.hash));
    if (todo.length) {
      const progress = (done: number) => useTextAudit.setState({ busy: { done, total: todo.length }, failed: false });
      progress(0);
      await document.fonts.ready;
      if (old()) return;
      meter = new TextMeter();
      let until = performance.now() + SLICE;
      for (let n = 0; n < todo.length; n++) {
        const item = todo[n]!;
        if (!memo.has(item.hash)) memo.set(item.hash, meter.measure(project, item));
        if (performance.now() < until) continue;
        progress(n + 1);
        await new Promise((r) => setTimeout(r));
        if (old()) return;
        until = performance.now() + SLICE;
      }
    }
    const cuts = items.flatMap((i) => {
      const cut = memo.get(i.hash);
      return cut ? [{ ...cut, key: i.key, hash: i.hash, ref: i.ref, kind: i.kind, page: i.kind === 'card' ? i.page : undefined, text: sample(i) }] : [];
    });
    useTextAudit.setState({ project: name, lang, busy: null, cuts, total: items.length, failed: false });
  } catch (e) {
    console.error('Conferir textos:', e);
    if (!old()) useTextAudit.setState({ busy: null, failed: true });
  } finally {
    meter?.dispose();
  }
}

// outro projeto: a medida em curso e do anterior
useEditor.subscribe((s, prev) => {
  if (s.projectName === prev.projectName) return;
  run++;
  known = new Map();
  useTextAudit.setState(CLEAN);
});

/** depois da primeira conferencia, acompanha as edicoes enquanto alguem olha o resultado */
export function useTextAuditFollow(): void {
  const project = useEditor((s) => s.project);
  const name = useEditor((s) => s.projectName);
  const ran = useTextAudit((s) => s.project === name && name !== null);
  const lang = useTextAudit((s) => s.lang);
  useEffect(() => {
    if (!ran || !project || !name) return;
    const t = setTimeout(() => void checkTexts(name, project, lang), 600);
    return () => clearTimeout(t);
  }, [ran, project, name, lang]);
}
