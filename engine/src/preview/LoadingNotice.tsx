// Aviso de carga do jogo e da previa. Neutro de proposito: o jogo e do autor, sem a marca Fude.

import { useGateStage, type ImageGate } from './imageGate';

export function LoadingNotice({ gate }: { gate: ImageGate }) {
  const stage = useGateStage(gate);
  if (stage === 0) return null;
  return (
    <div className="stage-loading" role="status">
      <span className="stage-loading-spin" aria-hidden />
      {stage === 1 ? 'Carregando…' : 'A imagem está demorando.'}
      {stage === 2 && <button onClick={gate.retry}>Tentar de novo</button>}
      {stage === 2 && <button onClick={gate.skip}>Seguir sem ela</button>}
    </div>
  );
}
