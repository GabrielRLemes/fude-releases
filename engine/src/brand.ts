// Marca do app: tudo que o usuario ve com o nome/extensao/cor sai daqui, para trocar facil no futuro.
// NAO coloque aqui identificadores persistentes (appId, pasta userData, pasta de projetos legada):
// trocar a marca nao pode mover dados nem perder saves.

import icone from './assets/brand/icone.png';

export const BRAND = {
  /** nome exibido na barra de cima, titulo da janela e dialogos */
  name: 'Fude VN Engine',
  /** nome curto (abas, notificacoes) */
  short: 'Fude',
  /** extensao do arquivo de projeto (etapa 4), sem ponto */
  projectExt: 'feng',
  /** cor de destaque padrao (verde-agua); o usuario pode trocar nas preferencias */
  accent: '#2ec4a6',
  /** logo (svg/png servido pelo app); null = usa o monograma. Mascote Chibi (proposta 2, .dupla/arte/logo-anime) */
  logo: icone as string | null,
  /** nome da mascote (筆, pincel). O app leva o nome dela. */
  mascotName: 'Fude',
} as const;
