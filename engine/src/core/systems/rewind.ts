import type { RunState } from '../types';
import type { CreateRewindSystem } from './api';

export const createRewindSystem: CreateRewindSystem = config => {
  const stack: RunState[] = [];
  // Voltar pula as esperas: parar numa delas traria o jogador de volta para a frente sozinho.
  const target = () => {
    let i = stack.length - 2;
    while (i >= 0) {
      const b = stack[i]!.blocker;
      if (b?.kind !== 'wait' || b.card) break;
      i--;
    }
    return i;
  };
  const canRewind = () => config.enabled && target() >= 0;
  return {
    push(state, events) {
      if (!config.enabled) return;
      if (config.choiceBarrier && events.some(event => event.type === 'choiceMade')) {
        stack.length = 0;
      }
      stack.push(structuredClone(state));
      if (stack.length > config.maxSteps) stack.shift();
    },
    canRewind,
    rewind() {
      if (!canRewind()) return null;
      stack.length = target() + 1;
      return structuredClone(stack[stack.length - 1]!);
    },
    clear() { stack.length = 0; },
    size: () => stack.length,
  };
};
