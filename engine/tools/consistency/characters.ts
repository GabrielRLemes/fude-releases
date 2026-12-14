// Personagens de teste de consistencia: designs unicos com peculiaridades verificaveis.
// face/body = o que NUNCA pode mudar (rosto separado do corpo: tracos do corpo vazavam para o rosto nas expressoes);
// hair/outfit = padrao (trocados nas variacoes).

export interface TestCharacter {
  id: string;
  sex: '1girl' | '1boy';
  face: string;
  body: string;
  hair: string;
  outfit: string;
  /** checklist para avaliacao visual */
  peculiar: string[];
  outfits: { id: string; tags: string }[];
  hairs: { id: string; tags: string }[];
}

export const CHARACTERS: TestCharacter[] = [
  {
    id: 'rin',
    sex: '1girl',
    face: 'teal hair, heterochromia, yellow right eye, purple left eye, scar across nose bridge, freckles, pointy ears',
    body: 'petite, short stature',
    hair: 'short asymmetrical hair, single long braid on left side',
    outfit: 'black hooded cloak, brown leather belt, black shorts, knee boots',
    peculiar: ['cabelo verde-água', 'heterocromia (direito amarelo, esquerdo roxo)', 'cicatriz no nariz', 'sardas', 'orelhas pontudas', 'baixinha'],
    outfits: [
      { id: 'escolar', tags: 'school uniform, sailor collar, pleated skirt' },
      { id: 'casual', tags: 'grey hoodie, blue jeans, sneakers' },
      { id: 'armadura', tags: 'silver knight armor, gauntlets' },
    ],
    hairs: [
      { id: 'rabo', tags: 'high ponytail' },
      { id: 'longo', tags: 'very long straight hair' },
    ],
  },
  {
    id: 'kael',
    sex: '1boy',
    face: 'dark skin, red eyes, white hair, red streak in hair, small black horns',
    body: 'tall, muscular, tribal tattoo on left arm',
    hair: 'undercut',
    outfit: 'sleeveless black shirt, cargo pants, combat boots',
    peculiar: ['pele escura', 'olhos vermelhos', 'cabelo branco com mecha vermelha', 'chifres pretos pequenos', 'tatuagem tribal no braço esquerdo', 'alto e musculoso'],
    outfits: [
      { id: 'terno', tags: 'black business suit, white shirt, necktie' },
      { id: 'inverno', tags: 'winter parka, scarf, gloves' },
      { id: 'samurai', tags: 'samurai armor' },
    ],
    hairs: [
      { id: 'rabo', tags: 'long hair, low ponytail' },
      { id: 'raspado', tags: 'buzz cut' },
    ],
  },
  {
    id: 'mibu',
    sex: '1girl',
    face: 'orange hair, green eyes, round glasses, mole under left eye, cat ears',
    body: 'plump, chubby, cat tail',
    hair: 'long wavy hair',
    outfit: 'yellow sweater, red plaid skirt, black pantyhose, loafers',
    peculiar: ['cabelo laranja', 'olhos verdes', 'óculos redondos', 'pinta sob o olho esquerdo', 'orelhas e cauda de gato', 'gordinha'],
    outfits: [
      { id: 'quimono', tags: 'blue floral kimono' },
      { id: 'macacao', tags: 'denim overalls, white t-shirt' },
      { id: 'gotico', tags: 'black gothic lolita dress' },
    ],
    hairs: [
      { id: 'coques', tags: 'twin buns' },
      { id: 'chanel', tags: 'short bob cut' },
    ],
  },
];

export const EXPRESSIONS = [
  { id: 'feliz', tags: 'smiling, happy, open mouth' },
  { id: 'brava', tags: 'angry, furrowed brow, clenched teeth' },
  { id: 'chorando', tags: 'crying, tears, sad' },
];

export const POSES = [
  { id: 'acenando', tags: 'waving, raised hand' },
  { id: 'bracos-cruzados', tags: 'arms crossed' },
  { id: 'mao-quadril', tags: 'hand on hip, walking' },
];

export const QUALITY = 'masterpiece, best quality, amazing quality';
export const BG = 'solo, full body, standing, simple background, white background';
export const NEGATIVE = 'lowres, worst quality, bad quality, bad anatomy, bad hands, extra fingers, jpeg artifacts, signature, watermark, blurry, multiple views, cropped, out of frame';
