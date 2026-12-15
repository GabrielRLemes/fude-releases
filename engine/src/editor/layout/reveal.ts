import { areaOf, openPanel, type AreaId, type CorePanelId } from './model';
import { focusPopout } from './PopoutHost';
import { usePrefs } from '../prefs';

/** mostra um painel onde ele estiver (outra janela, aba escondida) ou abre na area pedida */
export function reveal(panel: CorePanelId, area: AreaId) {
  const prefs = usePrefs.getState();
  if (prefs.popouts[panel]) focusPopout(panel);
  else prefs.setLayout((l) => openPanel(l, panel, areaOf(l, panel) ?? area));
}
