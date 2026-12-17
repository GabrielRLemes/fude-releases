// labs primeiro: as preferencias validam os paineis deles ao carregar
import './labs';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CrashGuard } from './editor/CrashGuard';
// fontes da identidade Fude, empacotadas (offline). So o subconjunto latino: cobre o portugues.
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import '@fontsource/nunito/latin-900.css';
import '@fontsource/nunito/latin-900-italic.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashGuard whole><App /></CrashGuard>
  </StrictMode>,
);
