import type { RunState } from '../types';
import type { CreateRewindSystem } from './api';

export const createRewindSystem: CreateRewindSystem = config => {
  const stack: RunState[] = [];
  const canRewind = () => config.enabled && stack.length > 1;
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
      stack.pop();
      return structuredClone(stack[stack.length - 1]!);
    },
    clear() { stack.length = 0; },
    size: () => stack.length,
  };
};
