// Fonte única para o renderer, a API de desenvolvimento e o empacotador.
export const edition = process.env.FUDE_EDITION ?? 'full';
if (edition !== 'full' && edition !== 'lite') {
  throw new Error('FUDE_EDITION deve ser full ou lite.');
}
