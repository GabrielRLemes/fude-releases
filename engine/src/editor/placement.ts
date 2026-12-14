type Point = { x: number; y: number };
type Size = { w: number; h: number };

/** Percorre anéis da grade em sentido horário, a partir da posição desejada. */
export function freeSpot(want: Point, size: Size, rects: readonly (Point & Size)[], gap = 24): Point {
  const dx = Math.max(1, size.w + gap);
  const dy = Math.max(1, size.h + gap);
  let col = 0;
  let row = 0;
  let vx = 1;
  let vy = 0;
  for (let length = 1; ; length++) {
    // A espiral cresce uma célula a cada duas viradas.
    for (let side = 0; side < 2; side++) {
      for (let step = 0; step < length; step++) {
        const x = want.x + col * dx;
        const y = want.y + row * dy;
        const blocked = rects.some((r) =>
          x < r.x + r.w + gap && x + size.w + gap > r.x &&
          y < r.y + r.h + gap && y + size.h + gap > r.y);
        if (!blocked) return { x, y };
        col += vx;
        row += vy;
      }
      [vx, vy] = [-vy, vx];
    }
  }
}
