// Mede um texto do jogo de verdade: o mesmo palco, CSS e fontes, fora da tela. Devolve o quanto ficou cortado.

import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { configOf } from '../../core/graph';
import { DEFAULT_HUD_CONFIG } from '../../core/systems/api';
import type { AuditItem } from '../../core/textAudit';
import type { Blocker, Frame, Project, StageText } from '../../core/types';
import { MainMenu } from '../../player/screens';
import { Stage } from '../../preview/Stage';

/** o tamanho do autor e o maior que o jogador pode pedir */
export const AUDIT_SCALES = [1, 1.6] as const;
export interface Cut {
  /** primeiro tamanho de leitura em que corta */
  scale: number;
  /** px da tela virtual (1280x720) que ficam de fora */
  px: number;
  /** out = passa da tela ou da caixa; scroll = da para ler, mas so rolando */
  how: 'out' | 'scroll';
}

const CALM = { reduceMotion: true, noFlashes: true };
const SLACK = 3; // arredondamento e sobra das letras

function frameFor(item: AuditItem): Frame {
  const { ref } = item;
  const blocker: Blocker | null = item.kind === 'dialogue'
    ? { kind: 'dialogue', ref, speakerId: null, speakerName: item.speaker, text: item.text, style: item.style ?? null, speed: 1, ...(item.place && { place: item.place }) } as Blocker
    : item.kind === 'choice' ? { kind: 'choice', ref, options: item.options.map((text, i) => ({ id: String(i), text })) }
      : item.kind === 'card' ? { kind: 'wait', ref, seconds: 1, card: item.card }
        : item.kind === 'menu' ? { kind: 'screen', ref, screen: 'mainMenu', data: { title: item.title }, results: item.buttons.map((label, i) => ({ id: String(i), label })) }
          : null;
  const texts: StageText[] | undefined = item.kind === 'text' ? [{
    name: 'audit', text: item.text, x: item.x, y: item.y, width: item.width, size: item.size, align: item.align, style: item.style ?? null,
    color: '#ffffff', back: '#000000', backOpacity: item.back ? 1 : 0, enter: 'none', duration: 0, source: ref,
  } as StageText] : undefined;
  return { background: null, characters: [], music: null, blocker, ...(texts && { texts }) } as Frame;
}

const PARTS: Record<AuditItem['kind'], string> = {
  dialogue: '.dialogue-text .typing, .speaker, .dialogue-hud',
  text: '.stage-text .typing',
  choice: '.choice-btn',
  card: '.vcard-body > *',
  menu: '.player-screen > *',
};
const BOXES: Record<AuditItem['kind'], string> = { dialogue: '.dialogue-text', text: '.stage-text', choice: '.choice-btn', card: '.vcard-body', menu: '.player-screen > *' };
const SCROLLS: Partial<Record<AuditItem['kind'], string>> = { dialogue: '.dialogue-text', choice: '.choices', menu: '.player-screen' };

function cutOf(stage: HTMLElement, kind: AuditItem['kind']): Omit<Cut, 'scale'> | null {
  // o que nao cabe dentro da propria caixa (palavra enorme, cartao cheio demais)
  let out = 0;
  for (const el of stage.querySelectorAll<HTMLElement>(BOXES[kind])) {
    out = Math.max(out, el.scrollWidth - el.clientWidth, kind === 'card' ? el.scrollHeight - el.clientHeight : 0);
  }
  const roll = SCROLLS[kind] && stage.querySelector<HTMLElement>(SCROLLS[kind]);
  const extra = roll ? roll.scrollHeight - roll.clientHeight : 0;
  const view = stage.getBoundingClientRect();
  const unit = 1280 / view.width;
  for (const el of stage.querySelectorAll<HTMLElement>(PARTS[kind])) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    out = Math.max(out, (view.left - r.left) * unit, (r.right - view.right) * unit);
    // quem rola nao corta em cima nem embaixo
    if (extra <= SLACK || !roll || !roll.contains(el)) out = Math.max(out, (view.top - r.top) * unit, (r.bottom - view.bottom) * unit);
  }
  // o próprio rolável também precisa caber (caixa posta rente à borda)
  if (roll && extra > SLACK) {
    const r = roll.getBoundingClientRect();
    if (r.height) out = Math.max(out, (view.top - r.top) * unit, (r.bottom - view.bottom) * unit);
  }
  if (out > SLACK) return { px: Math.round(out), how: 'out' };
  return extra > SLACK ? { px: Math.round(extra), how: 'scroll' } : null;
}

/** palco escondido, usado por um item de cada vez */
export class TextMeter {
  private host = document.createElement('div');
  private root: Root;
  private key = 0;
  constructor() {
    this.host.className = 'audit-host';
    this.host.inert = true;
    this.host.setAttribute('aria-hidden', 'true');
    document.body.append(this.host);
    this.root = createRoot(this.host);
  }
  measure(project: Project, item: AuditItem): Cut | null {
    const hud = configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG);
    const frame = frameFor(item);
    for (const scale of AUDIT_SCALES) {
      const key = ++this.key;
      // chave nova por medida: nada do item anterior (ajuste de tamanho, rolagem) pode sobrar
      flushSync(() => this.root.render(
        <Stage key={key} project={project} frame={frame} animKey={key} screenEffects={[]} effectsKey={0} cps={0} assetUrl={() => null} comfort={CALM} textScale={scale}
          hudMock={item.kind === 'dialogue'}
          renderScreen={(b) => (
            <MainMenu title={String(b.data.title)} buttons={b.results} hud={hud}>
              {item.kind === 'menu' && item.progress && <div className="progress">Progresso: 100% · Finais: 10</div>}
            </MainMenu>
          )} />,
      ));
      const cut = cutOf(this.host.querySelector<HTMLElement>('.stage')!, item.kind);
      if (cut) return { ...cut, scale };
    }
    return null;
  }
  dispose() {
    this.root.unmount();
    this.host.remove();
  }
}
