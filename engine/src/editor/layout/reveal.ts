import { openPanel, type CorePanelId } from './model';
import { focusPopout } from './PopoutHost';
import { usePrefs } from '../prefs';

/** mostra um painel onde ele estiver (outra janela, aba escondida) ou abre na casa dele */
export function reveal(panel: CorePanelId) {
  const prefs = usePrefs.getState();
  if (prefs.popouts[panel]) focusPopout(panel);
  else prefs.setLayout((l) => openPanel(l, panel));
}
