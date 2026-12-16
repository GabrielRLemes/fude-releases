// Estilo da caixa de dialogo e da barra de botoes a partir do Config: HUD (fonte unica para Stage, preview e painel Interface).

import type { CSSProperties } from 'react';
import type { UiKey, UiText } from '../core/i18n/ui';
import { DEFAULT_HUD_CONFIG, type HudConfig } from '../core/systems/api';

const clamp = (v: unknown, a: number, b: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d;
};
const HEX = /^#[0-9a-fA-F]{6}$/;
export function rgba(hex: unknown, alpha: number, fallback = '#0a0a14'): string {
  const h = typeof hex === 'string' && HEX.test(hex) ? hex : fallback;
  const n = parseInt(h.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function dialogBoxStyle(hud: HudConfig): CSSProperties {
  const w = clamp(hud.dialogWidth, 10, 100, 94);
  const pos =
    hud.dialogPosition === 'custom'
      ? { left: `${clamp(hud.dialogX, -20, 100, 3)}%`, top: `${clamp(hud.dialogY, -20, 100, 68)}%`, right: 'auto', bottom: 'auto', width: `${w}%` }
      : {
          left: `${(100 - w) / 2}%`,
          right: `${(100 - w) / 2}%`,
          ...(hud.dialogPosition === 'top'
            ? { top: 28, bottom: 'auto' }
            : hud.dialogPosition === 'middle'
              ? { top: '50%', bottom: 'auto', transform: 'translateY(-50%)' }
              : {}),
        };
  const shape = hud.dialogShape;
  const none = shape === 'none';
  const radius = shape === 'rect' ? 0 : shape === 'pill' ? 999 : clamp(hud.dialogRadius, 0, 60, 10);
  const border = `${clamp(hud.dialogBorderWidth, 0, 12, 2)}px solid ${HEX.test(String(hud.dialogBorderColor)) ? hud.dialogBorderColor : '#5a5a6e'}`;
  const pad = clamp(hud.dialogPadding, 0, 80, 26);
  return {
    ...pos,
    minHeight: clamp(hud.dialogHeight, 40, 700, 170),
    background: none ? 'transparent' : rgba(hud.dialogBg, clamp(hud.dialogOpacity, 0, 1, 0.82)),
    border: none ? 'none' : border,
    borderRadius: radius,
    padding: shape === 'pill' ? `${pad}px ${pad + 30}px` : pad,
    color: HEX.test(String(hud.textColor)) ? hud.textColor : '#ffffff',
    '--box-bg': rgba(hud.dialogBg, clamp(hud.dialogOpacity, 0, 1, 0.82)),
  } as unknown as CSSProperties;
}

/** classes extras da caixa: forma de balao e estilo do nome */
export const dialogBoxClass = (hud: HudConfig) =>
  ['dialogue-box', hud.dialogShape === 'speech' ? 'box-speech' : '', `speaker-${hud.speakerStyle ?? 'tag'}`].filter(Boolean).join(' ');

/** container da barra de botoes fora da caixa (cantos ou livre) */
export function hudBarStyle(hud: HudConfig): CSSProperties {
  const s = clamp(hud.hudScale, 0.5, 3, 1);
  const corner = hud.hudPosition;
  const origin = corner === 'custom' ? '0 0' : `${corner.includes('top') ? 'top' : 'bottom'} ${corner.includes('left') ? 'left' : 'right'}`;
  return {
    ...(corner === 'custom' ? { left: `${clamp(hud.hudX, -20, 100, 80)}%`, top: `${clamp(hud.hudY, -20, 100, 4)}%`, right: 'auto', bottom: 'auto', maxWidth: 'none', width: 'max-content' } : {}),
    flexDirection: hud.hudDirection === 'column' ? 'column' : 'row',
    transform: s === 1 ? undefined : `scale(${s})`,
    transformOrigin: origin,
    ...hudButtonVars(hud),
  } as CSSProperties;
}

/** cores e forma dos botoes (CSS vars lidas por .hud button e .dialogue-hud button) */
export function hudButtonVars(hud: HudConfig): CSSProperties {
  return {
    gap: clamp(hud.hudGap, 0, 40, 6),
    '--hb-bg': rgba(hud.hudBg, clamp(hud.hudOpacity, 0, 1, 0.08), '#ffffff'),
    '--hb-fg': HEX.test(String(hud.hudTextColor)) ? hud.hudTextColor : '#ffffff',
    '--hb-r': hud.hudShape === 'rect' ? '0px' : hud.hudShape === 'pill' ? '999px' : '4px',
  } as CSSProperties;
}

/** cores e cantos das escolhas, do menu e dos saves. Originais: nao poe nada e cada tela fica com o visual de sempre */
export function uiVars(hud: HudConfig): CSSProperties {
  if (hud.uiStyle !== 'custom') return {};
  return {
    '--ui-bg': rgba(hud.uiBg, clamp(hud.uiOpacity, 0, 1, 0.9), DEFAULT_HUD_CONFIG.uiBg),
    '--ui-hover': 'color-mix(in srgb, var(--ui-bg), #808080 25%)',
    '--ui-fg': HEX.test(String(hud.uiText)) ? hud.uiText : '#ffffff',
    '--ui-bd': HEX.test(String(hud.uiBorder)) ? hud.uiBorder : '#ffffff',
    '--ui-r': `${clamp(hud.uiRadius, 0, 60, 8)}px`,
  } as CSSProperties;
}
export const choiceStyle = (hud: HudConfig) => ({ '--choice-w': `${clamp(hud.choiceWidth, 160, 1180, 520)}px` }) as CSSProperties;

/** --ts = tamanho de leitura escolhido pelo jogador (posto pelo Stage) */
export const dialogTextStyle = (hud: HudConfig): CSSProperties => ({ fontSize: `calc(${clamp(hud.textSize, 12, 72, 30)}px * var(--ts, 1))` });

export const HUD_BUTTON_LABELS: [keyof HudConfig, UiKey][] = [
  ['rewind', 'hudRewind'],
  ['auto', 'hudAuto'],
  ['skip', 'hudSkip'],
  ['log', 'hudLog'],
  ['save', 'save'],
  ['load', 'load'],
  ['quicksave', 'hudQuickSave'],
  ['quicksave', 'hudQuickLoad'],
  ['settings', 'hudSettings'],
];

/** botoes de mentira para o editor ver o layout */
export function HudMock({ hud, t }: { hud: HudConfig; t: UiText }) {
  return (
    <>
      {HUD_BUTTON_LABELS.filter(([k]) => hud[k]).map(([, label], i) => (
        <button key={i} tabIndex={-1}>
          {t(label)}
        </button>
      ))}
      <button tabIndex={-1}>{t('hudMenu')}</button>
    </>
  );
}
