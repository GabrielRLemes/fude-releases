import { useState } from 'react';
import { desktop } from '../desktopApi';
import { FudeArt } from './fude';

export function BootError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const [status, setStatus] = useState('');

  async function copyDetails() {
    try {
      await navigator.clipboard.writeText(message);
      setStatus('Detalhes copiados.');
    } catch {
      setStatus('Selecione o texto em Detalhes técnicos e copie com Ctrl+C.');
    }
  }

  return (
    <main className="boot-error">
      <FudeArt kind="erro" size={150} lines />
      <h1 className="boot-title">Não foi possível iniciar o editor</h1>
      <div className="boot-actions">
        <button type="button" onClick={onRetry}>Tentar de novo</button>
        {desktop.isDesktop && (
          <button type="button" onClick={() => void desktop.openProjectsFolder().catch(() =>
            setStatus('Não foi possível abrir a pasta de projetos.'))}>
            Abrir pasta de projetos
          </button>
        )}
        <button type="button" onClick={copyDetails}>Copiar detalhes</button>
      </div>
      <p className="boot-status" role="status">{status}</p>
      <details className="boot-details">
        <summary>Detalhes técnicos</summary>
        <pre className="boot-message" style={{ userSelect: 'text', whiteSpace: 'pre-wrap' }}>{message}</pre>
      </details>
    </main>
  );
}
