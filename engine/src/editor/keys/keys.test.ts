import { describe, expect, it } from 'vitest';
import type { MotionKey } from '../../core/types';
import { freeTime, insertKey, moveKey, poseAt, retarget, withPose } from './keys';

const k = (id: string, t: number, p: Partial<MotionKey> = { x: 0 }): MotionKey => ({ id, t, ease: 'linear', ...p });

describe('chaves no editor', () => {
  it('parte da luz atual e mantém a cor ao gravar e inserir uma chave', () => {
    const pose = { x: 15, y: 10, size: 35, intensity: 0.3, color: '#fafafa' };
    const keys = retarget({ target: 'character' }, 'light', pose)!;
    expect(keys[0]).toMatchObject(pose);
    expect(withPose(keys, 1, { color: '#abc' })!.keys[0]?.color).toBe('#abc');
    expect(insertKey(keys, 'light', pose, 0.5)!.keys[0]?.color).toBe('#fafafa');
  });
  it('grava na chave do instante ou cria outra, em ordem', () => {
    const keys = [k('k1', 1, { x: 10 }), k('k3', 2, { x: 20 })];
    expect(withPose(keys, 1.001, { x: 33.333 })!.keys[0]).toEqual({ ...keys[0], x: 33.3 });
    const made = withPose(keys, 1.5, { scale: 1.2345 })!;
    expect(made.keys.map((x) => x.t)).toEqual([1, 1.5, 2]);
    expect(made.keys[1]).toEqual({ id: made.id, t: 1.5, ease: 'smooth', scale: 1.23 });
    expect(new Set(made.keys.map((x) => x.id)).size).toBe(3);
    expect(withPose(Array.from({ length: 40 }, (_, i) => k(`a${i}`, i)), 50, { x: 1 })).toBeNull();
  });
  it('chave nova no cursor guarda o valor de agora, so dos campos que ja se animam', () => {
    const keys = [k('k1', 2, { x: 100, opacity: 0 })];
    const made = insertKey(keys, 'character', { x: 0, y: 100, scale: 1, opacity: 1, angle: 0 }, 1)!;
    expect(made.keys[0]).toMatchObject({ t: 1, x: 50, opacity: 0.5 });
    expect(made.keys[0]).not.toHaveProperty('y');
    expect(poseAt(made.keys, 'character', undefined, 2)).toMatchObject({ x: 100, opacity: 0 });
  });
  it('com curvas diferentes a chave nova segue a de quem anda', () => {
    const keys = [k('k1', 1, { opacity: 0, ease: 'hold' }), k('k2', 2, { x: 100 })];
    const from = { x: 0, y: 100, scale: 1, opacity: 1, angle: 0 };
    const made = insertKey(keys, 'character', from, 0.5)!.keys;
    expect(made[0]).toMatchObject({ t: 0.5, ease: 'linear', x: 25, opacity: 1 });
    for (const t of [0.25, 0.75, 1, 1.5]) expect(poseAt(made, 'character', from, t)).toEqual(poseAt(keys, 'character', from, t));
    expect(insertKey([k('k1', 1, { x: 5, ease: 'hold' })], 'character', from, 0.5)!.keys[0]!.ease).toBe('hold');
  });
  it('mover nunca junta duas chaves', () => {
    const keys = [k('a', 0), k('b', 1), k('c', 1.01)];
    expect(freeTime(keys, 'a', 1)).toBe(0.99);
    expect(moveKey(keys, 'a', 1).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(moveKey(keys, 'a', 5).map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(freeTime([k('a', 1), k('b', 0)], 'a', -3)).toBe(0.01);
  });
  it('trocar o alvo refaz as chaves so quando elas nao servem', () => {
    expect(retarget({ target: 'character', keys: [k('k1', 2)] }, 'camera')).toEqual([{ id: 'k1', t: 2, ease: 'smooth', x: 50, y: 50, zoom: 1 }]);
    expect(retarget({ target: 'camera', keys: [k('k1', 2, { zoom: 2 })] }, 'camera')).toBeNull();
  });
});
