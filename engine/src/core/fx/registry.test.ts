import { describe, expect, it } from 'vitest';
import { FX_TYPES, getDef } from '../catalog';
import { comfortOf, FULL_COMFORT, FX_DEFS, fxDef, normalizeEffect } from './registry';

describe('registro de efeitos de personagem', () => {
  it('preserva ids, campos, limites, padrões e ordem do catálogo 0.7.0', () => {
    expect(FX_TYPES).toEqual(['fxShake', 'fxPulse', 'fxBlur', 'fxFloat', 'fxGlow', 'fxTint', 'fxFlash', 'fxBreathe', 'fxSilhouette', 'fxMono', 'fxSepia', 'fxOutline']);
    expect(getDef('fxSilhouette')!.fields).toEqual([{ key: 'color', label: 'Cor', type: 'color' }]);
    expect(getDef('fxSilhouette')!.defaults()).toEqual({ kind: 'silhouette', color: '#000000' });
    for (const type of FX_TYPES.slice(0, 8)) {
      const node = getDef(type)!;
      const kind = type.slice(2).toLowerCase();
      const color = ['glow', 'tint', 'flash'].includes(kind);
      expect(fxDef(kind)).toMatchObject({ kind, version: 1, target: 'character', label: node.label });
      expect(node.fields).toEqual([
        { key: 'intensity', label: 'Intensidade', type: 'number', min: 0, max: 1, step: 0.05 },
        { key: 'speed', label: 'Velocidade', type: 'number', min: 0.1, max: 5, step: 0.1 },
        ...(color ? [{ key: 'color', label: 'Cor', type: 'color' }] : []),
      ]);
      expect(node.defaults()).toEqual({ kind, intensity: 0.5, speed: 1, ...(color ? { color: '#ffffff' } : {}) });
    }
    const quick = getDef('showCharacter')!.fields.find(f => f.key === 'quickFx');
    expect(quick?.options?.map(o => o.value)).toEqual(['none', 'shake', 'pulse', 'float', 'glow', 'blur', 'breathe', 'silhouette', 'mono', 'sepia']);
  });

  it.each(['mono', 'sepia'])('normaliza %s com intensidade apenas', kind => {
    expect(fxDef(kind)).toMatchObject({ moving: false, layer: 'stack', params: [{ key: 'intensity' }] });
    expect(normalizeEffect({ kind, intensity: 2, speed: 4, color: 'red' }))
      .toStrictEqual({ kind, intensity: 1, speed: 1 });
  });

  it('distingue movimento, flashes e máscaras para o palco', () => {
    const defs = Object.values(FX_DEFS);
    expect(defs.filter(d => d.moving).map(d => d.kind)).toEqual(['shake', 'pulse', 'float', 'breathe']);
    expect(defs.filter(d => d.flashy).map(d => d.kind)).toEqual(['flash']);
    expect(defs.filter(d => d.layer === 'mask').map(d => d.kind)).toEqual(['tint', 'flash', 'silhouette']);
  });

  it('limita sem converter texto ou inventar cor em projetos antigos', () => {
    expect(normalizeEffect({ kind: 'tint', intensity: -1, speed: 7, color: '#abcdef' }))
      .toEqual({ kind: 'tint', intensity: 0, speed: 5, color: '#abcdef' });
    expect(normalizeEffect({ kind: 'pulse', intensity: 2, speed: 0, color: '' }))
      .toStrictEqual({ kind: 'pulse', intensity: 1, speed: 0.1 });
    for (const bad of [undefined, null, '3', NaN, Infinity, false]) {
      expect(normalizeEffect({ kind: 'glow', intensity: bad, speed: bad }))
        .toStrictEqual({ kind: 'glow', intensity: 0.5, speed: 1 });
    }
  });

  it('ignora dados inválidos e nomes herdados de Object', () => {
    for (const kind of [null, undefined, [], ['pulse'], 'futuro', '__proto__', 'constructor', 'toString']) {
      expect(fxDef(kind)).toBeNull();
      expect(normalizeEffect({ kind })).toBeNull();
      expect(normalizeEffect(kind)).toBeNull();
    }
  });
});

it('combina as escolhas do jogador com o sistema sem habilitar flashes no reduzido', () => {
  expect(FULL_COMFORT).toEqual({ reduceMotion: false, noFlashes: false });
  for (const s of [null, undefined, {}]) expect(comfortOf(s, false)).toEqual(FULL_COMFORT);
  for (const system of [false, true]) for (const motion of [0, 1]) for (const flashes of [0, 1]) {
    const full = !system && motion === 1;
    expect(comfortOf({ motion, flashes }, system)).toEqual({ reduceMotion: !full, noFlashes: !(full && flashes === 1) });
  }
});
