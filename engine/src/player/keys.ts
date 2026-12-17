export type GameKey = 'advance' | 'back' | 'auto' | 'skip' | 'log' | 'hide' | 'help' | 'escape' | 'prev' | 'next' | { option: number };

const keys = new Map<string, GameKey>([
  ['Enter', 'advance'], [' ', 'advance'], ['ArrowLeft', 'back'], ['PageUp', 'back'],
  ['ArrowUp', 'prev'], ['ArrowDown', 'next'], ['Escape', 'escape'], ['F1', 'help'],
  ['a', 'auto'], ['s', 'skip'], ['l', 'log'], ['h', 'hide'],
]);

export function gameKeyOf(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'repeat'>, typing: boolean): GameKey | null {
  if (typing || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return null;
  if (/^[1-9]$/.test(e.key)) return { option: Number(e.key) - 1 };
  return keys.get(e.key.length === 1 ? e.key.toLowerCase() : e.key) ?? null;
}

// Jogar e Fechar o jogo ocupam a mesma posicao. Teclado envia detail 0.
export function canClosePlayer(detail: number): boolean {
  return detail <= 1;
}
