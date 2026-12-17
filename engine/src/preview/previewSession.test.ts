import { expect, it } from 'vitest';
import { usePreviewSession } from './previewSession';

it('limpa a mensagem da cena anterior ao zerar a previa e preserva uma mensagem nova', () => {
  const { set, reset } = usePreviewSession.getState();
  try {
    set({ playing: true, message: 'Tocando desde A' });
    set({ playing: false, run: null, shown: null });
    expect(usePreviewSession.getState().message).toBe('');
    set({ run: null, message: 'Sem cena' });
    expect(usePreviewSession.getState().message).toBe('Sem cena');
  } finally {
    reset(null);
  }
});
