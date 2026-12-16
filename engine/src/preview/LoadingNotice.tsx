// Aviso de carga do jogo e da previa. Neutro de proposito: o jogo e do autor, sem a marca Fude.

import type { UiText } from '../core/i18n/ui';
import { useGateStage, type ImageGate } from './imageGate';

export function LoadingNotice({ gate, t }: { gate: ImageGate; t: UiText }) {
  const stage = useGateStage(gate);
  if (stage === 0) return null;
  return (
    <div className="stage-loading" role="status">
      <span className="stage-loading-spin" aria-hidden />
      {stage === 1 ? t('loading') : t('imageSlow')}
      {stage === 2 && <button onClick={gate.retry}>{t('tryAgain')}</button>}
      {stage === 2 && <button onClick={gate.skip}>{t('goWithout')}</button>}
    </div>
  );
}
