import type { Rectangle } from 'electron';

export type Panel = 'preview' | 'generator';

export function allowedPanel(mainContents: boolean, appFrame: boolean, full: boolean,
  { url, frameName, features, postBody }: Pick<Electron.HandlerDetails, 'url' | 'frameName' | 'features' | 'postBody'>): Panel | null {
  if (!mainContents || !appFrame || url !== 'about:blank' || features || postBody) return null;
  if (frameName === 'fude-pop-preview') return 'preview';
  if (full && frameName === 'fude-pop-generator') return 'generator';
  return null;
}

/** Coordenadas DIP. Mantem a janela na tela com maior intersecao ou volta a principal. */
export function fitBounds(saved: unknown, primary: Rectangle, areas: Rectangle[]): Rectangle {
  const r = saved as Partial<Rectangle> | null;
  const valid = r && [r.x, r.y, r.width, r.height].every(Number.isSafeInteger) && r.width! > 0 && r.height! > 0;
  const rect = valid ? r as Rectangle : null;
  let area = primary;
  let best = 0;
  if (rect) {
    for (const a of areas) {
      const w = Math.min(rect.x + rect.width, a.x + a.width) - Math.max(rect.x, a.x);
      const h = Math.min(rect.y + rect.height, a.y + a.height) - Math.max(rect.y, a.y);
      if (w > 0 && h > 0 && w * h > best) {
        area = a;
        best = w * h;
      }
    }
  }
  const width = Math.min(area.width, Math.max(360, rect?.width ?? 960));
  const height = Math.min(area.height, Math.max(240, rect?.height ?? 640));
  const x = best && rect ? rect.x : area.x + Math.floor((area.width - width) / 2);
  const y = best && rect ? rect.y : area.y + Math.floor((area.height - height) / 2);
  return {
    width, height,
    x: Math.max(area.x, Math.min(area.x + area.width - width, x)),
    y: Math.max(area.y, Math.min(area.y + area.height - height, y)),
  };
}
