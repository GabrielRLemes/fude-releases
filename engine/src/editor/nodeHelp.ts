// Explicacao curta de cada node (paleta, busca rapida, topo do inspetor). Texto para quem nao programa.

export interface NodeHelp {
  /** uma frase: o que o node faz (descricao) */
  line: string;
  /** um uso concreto, em uma frase ("Ex.: ...") */
  example: string;
  /** dicas avancadas (aparecem recolhidas no inspetor) */
  tips?: string[];
  /** palavras extras para a busca (sinonimos) */
  keys?: string;
}

export const NODE_HELP: Record<string, NodeHelp> = {
  start: { line: 'Ponto de partida do capítulo: o jogo começa a ler daqui.', example: 'O capítulo 2 começa aqui, logo depois do "Novo jogo" ou de um "Ir para cena".', tips: ['Cada capítulo tem um só Início.', '"Novo jogo" no menu aponta para um Início.'], keys: 'comeco inicio entrada' },
  scene: { line: 'Marca o começo de uma cena com nome, para organizar e para "Ir para cena".', example: '"Telhado da escola, fim de tarde": fundo novo com fade e música calma.', tips: ['Use nomes curtos: eles aparecem na Lista de falas e nos destinos de salto.'], keys: 'capitulo parte marcador' },
  jump: { line: 'Pula para outra cena, mesmo em outro capítulo.', example: 'Depois da rota da Aiko, as duas escolhas pulam para a cena "Festival".', tips: ['Bom para juntar caminhos de escolhas diferentes no mesmo ponto.'], keys: 'ir pular goto salto' },
  end: { line: 'Termina a história (ou um final). O jogador volta ao menu.', example: '"Final bom": depois da última fala da confissão, o jogo volta ao menu.', tips: ['Dê um nome ao final ("Final bom") para reconhecer nos testes.', 'Dá para trocar o "FIM", pôr uma mensagem, uma imagem de fundo e as cores.', 'Para créditos, ligue o node Créditos antes deste.'], keys: 'final fim termino' },
  titleCard: { line: 'Mostra um título grande: nome do capítulo, "Três dias depois", lugar e hora…', example: '"Capítulo 2: O Presente" em tela cheia, entre a noite e a manhã seguinte.', tips: ['{capitulo} vira o nome do capítulo, e o cartão já nasce assim.', 'Coloque antes da próxima Cena: ao sair, o cartão cobre a troca e a cena nova aparece por baixo.', 'No formato "Canto", serve para lugar e hora por cima da cena.', 'O jogador passa com um clique. Para esperar sempre por ele, marque "Só passar com clique".'], keys: 'titulo capitulo cartao texto tela lugar hora data local legenda abertura' },
  passage: { line: 'Tela com arte e uma dica entre duas partes da história, com jeito de carregamento.', example: 'Arte do trem na chuva, a dica "Salve antes das escolhas" e três pontinhos.', tips: ['A animação é só visual: ela dura o tempo do cartão e não mede carregamento de verdade.', 'Para só um título, use o Cartão de título.'], keys: 'passagem carregando loading dica arte transicao espera barra' },
  credits: { line: 'Créditos em páginas: cada página aparece sozinha e passa para a próxima.', example: 'Página 1 "Roteiro", página 2 "Arte", página 3 "Obrigado por jogar!".', tips: ['Ligue um Fim depois dos créditos.', 'O tempo vale para cada página. O clique adianta.', 'Página com muito texto diminui a letra; prefira dividir em duas.'], keys: 'creditos equipe nomes final paginas agradecimento' },
  background: { line: 'Troca a imagem de fundo do cenário, com transição.', example: 'Sai da sala de aula e entra no corredor com um fade de 1 segundo.', tips: ['"Fade" é a mais discreta. "Empurrar" e "cortina" marcam mudança de lugar; "via cor" marca passagem de tempo.', 'A transição só mexe no fundo: os personagens continuam na frente. Para trocar todo mundo, esconda-os antes.', '"Esperar a transição terminar" segura a próxima fala até o fundo novo aparecer.'], keys: 'cenario fundo bg imagem transicao cortina iris empurrar zoom' },
  colorLook: { line: 'Muda as cores da cena: noite, entardecer, lembrança, preto e branco…', example: 'A lembrança da infância fica em sépia até a Aiko acordar.', tips: ['Continua ligado nas próximas falas, fundos e cenas. Para desligar, use outro com "Normal".', '"Personalizado" começa das cores do clima que estava escolhido e deixa ajustar cada uma.', 'O clima do cenário inteiro e o clima só do fundo são separados: dá para ter noite com o fundo desfocado.', 'A caixa de fala, as escolhas e os menus nunca mudam de cor.'], keys: 'cor filtro noite tarde sepia preto branco memoria lembranca sonho desfocar fundo vinheta clima luz' },
  showCharacter: { line: 'Coloca um personagem na tela, com expressão, posição e entrada animada.', example: 'A Aiko entra pela direita, sorrindo, e para em 70% da tela.', tips: ['x e y em % da tela: 50/100 é o centro embaixo.', 'Mostrar de novo o mesmo personagem só move ou troca expressão.'], keys: 'personagem sprite entrar aparecer' },
  hideCharacter: { line: 'Tira um personagem da tela, com saída animada.', example: 'O professor sai pela esquerda quando o sinal toca.', tips: ['"Para fora da tela" faz o personagem andar até sumir; "deslizar" some no meio do caminho.'], keys: 'personagem sair sumir esconder' },
  characterAction: { line: 'Faz um personagem em cena reagir uma vez: pulo, susto ou aceno.', example: 'A Aiko dá um pulinho de alegria ao abrir o presente.', tips: ['O personagem precisa já estar em cena.', 'Logo depois de "Mostrar personagem", a reação espera a entrada terminar.', 'Toca uma vez e volta ao normal; para movimento contínuo, use um node de efeito.', 'Quem joga com "Reduzir movimento" não vê a reação.'], keys: 'reacao pular pulo susto aceno cumprimentar animar emote' },
  expression: { line: 'Troca só a expressão de um personagem que já está na tela.', example: 'A Aiko passa de "sorrindo" para "corada" logo depois do elogio.', tips: ['Mais leve que "Mostrar personagem" quando só o rosto muda.'], keys: 'rosto emocao sorriso face' },
  screenEffect: { line: 'Efeito na tela toda: tremor, clarão, escurecer…', example: 'A porta bate: a tela treme por meio segundo.', tips: ['Em "Alcance", escolha só o cenário para a caixa de fala continuar parada e legível.', 'Use clarão rápido (0,2 s) para impacto; escurecer longo para passagem de tempo.'], keys: 'tremor flash clarao tela' },
  dialogue: { line: 'Uma fala: quem fala e o texto que aparece na caixa de diálogo.', example: 'Aiko: "Você veio mesmo!" — com a palavra "mesmo" tremendo.', tips: ['Marcações como [wave]…[/wave] e [pause=0.5] animam o texto.', 'Sem personagem = narrador.', '"Onde aparece" tira a fala da caixa: no centro para pensamento, embaixo para legenda.', '"Como aparece" muda só esta fala. O padrão do jogo fica na aba Interface.'], keys: 'texto fala falar dialogo narrador legenda pensamento' },
  choice: { line: 'Mostra opções para o jogador; cada opção segue por uma saída.', example: '"Aceitar o convite" leva à rota da Aiko; "Recusar" volta para casa.', tips: ['Cada opção pode ter condição para aparecer.'], keys: 'opcao escolha menu decisao' },
  showText: { line: 'Deixa um texto por cima da cena enquanto as falas seguem.', example: 'A mensagem no celular da Aiko fica no canto enquanto os dois conversam.', tips: ['Arraste na prévia para mudar o lugar.', 'Use o mesmo nome em outro "Texto na tela" para trocar o que está escrito.', 'Não espera clique. Para isso, use a Fala com "Onde aparece" no centro.'], keys: 'texto legenda placa mensagem titulo flutuante sms carta' },
  hideText: { line: 'Tira da cena um "Texto na tela", ou todos.', example: 'A mensagem some quando ela guarda o celular.', tips: ['Com o nome vazio, tira todos.', 'Se o texto já some na próxima cena, este node não é preciso.'], keys: 'esconder remover apagar texto legenda' },
  textStyle: { line: 'Muda o visual do texto das próximas falas (cor, tamanho, velocidade).', example: 'Ligado na fala do fantasma: letras azuladas e um pouco maiores.', tips: ['Ligue a saída na entrada "estilo" da fala.'], keys: 'fonte cor texto estilo velocidade' },
  setVariable: { line: 'Guarda ou altera um valor (pontos de afeto, chave pega, etc.).', example: 'Soma 1 em "afeto_aiko" quando o jogador elogia o desenho dela.', tips: ['"Somar" é o mais comum para pontuação de rotas.'], keys: 'variavel valor pontos flag' },
  remember: { line: 'Anota um fato que a história lembra depois ("ela viu a carta").', example: 'Anota "viu a carta" para a Aiko comentar no capítulo 3.', keys: 'memoria lembrar fato' },
  forget: { line: 'Apaga um fato anotado com "Lembrar".', example: 'Depois de explicar a carta, a história esquece "viu a carta".', keys: 'memoria esquecer apagar' },
  condition: { line: 'Segue por "sim" ou "não" conforme valores guardados.', example: 'Se "afeto_aiko" for 3 ou mais, segue para a confissão; senão, para a despedida.', tips: ['Junte várias regras com E (todas) ou OU (alguma).'], keys: 'se if condicao rota' },
  switch: { line: 'Escolhe um caminho entre vários conforme o valor de uma variável.', example: '"rota" = 1, 2 ou 3: cada valor leva ao final de uma personagem.', keys: 'casos switch varios' },
  wait: { line: 'Pausa a história por alguns segundos.', example: 'Dois segundos de silêncio antes da resposta, só com a chuva tocando.', keys: 'pausa esperar tempo delay' },
  playAudio: { line: 'Toca música, som ambiente, efeito sonoro ou voz.', example: 'Começa a música do festival e, por cima, o som de fogos.', tips: ['Música troca a anterior com fade; efeito sonoro toca por cima.'], keys: 'musica som audio bgm sfx voz' },
  stopAudio: { line: 'Para o som de um canal (música, ambiente…).', example: 'Corta a música de repente quando a notícia chega.', keys: 'parar musica silencio' },
  gameBoot: { line: 'Onde o jogo liga, antes do menu principal.', example: 'Ao abrir o jogo: logo do estúdio e depois o menu principal.', keys: 'boot ligar abrir' },
  mainMenu: { line: 'Tela de menu principal: título e botões.', example: 'Título "Pétalas de Outono" com Novo jogo, Continuar, Carregar e Sair.', keys: 'menu titulo tela inicial' },
  newGame: { line: 'Começa uma partida nova a partir de um Início.', example: 'O botão "Novo jogo" do menu começa no Início do capítulo 1.', keys: 'novo jogo comecar' },
  continueGame: { line: 'Retoma o último save automático.', example: 'O botão "Continuar" volta exatamente à última fala lida.', keys: 'continuar retomar' },
  loadScreen: { line: 'Abre a tela de carregar saves.', example: 'O botão "Carregar" do menu mostra a lista de saves.', keys: 'carregar load save' },
  saveScreen: { line: 'Abre a tela de salvar.', example: 'Um botão "Salvar" no menu de pausa abre os espaços de save.', keys: 'salvar save' },
  settingsScreen: { line: 'Abre a tela de configurações do jogo.', example: 'O botão "Opções" abre volume, velocidade do texto e tela cheia.', keys: 'opcoes configuracoes volume' },
  quitGame: { line: 'Fecha o jogo.', example: 'O botão "Sair" do menu principal fecha a janela do jogo.', keys: 'sair fechar' },
  saveConfig: { line: 'Quantos espaços de save e de save automático o jogo tem.', example: '12 espaços de save e 3 automáticos que se revezam.', keys: 'slots saves configuracao' },
  rewindConfig: { line: 'Deixa o jogador voltar falas (e se pode voltar antes de escolhas).', example: 'Voltar até 50 falas, mas sem desfazer uma escolha já feita.', keys: 'voltar rewind desfazer' },
  progressConfig: { line: 'Regras de progresso: o que conta como lido, pular texto lido…', example: 'Pular só o texto já lido, para quem rejoga atrás de outro final.', keys: 'progresso lido skip' },
  hudConfig: { line: 'Botões e caixa de diálogo do jogo: quais aparecem, onde e com que cara.', example: 'Caixa de diálogo embaixo, translúcida, com botões Auto, Pular e Menu.', tips: ['Para arrastar a caixa e os botões, use o painel Interface do jogo.', '"Destacar quem fala" escurece os outros personagens durante a fala.'], keys: 'hud botoes caixa interface destaque falante foco escurecer' },
  fxShake: { line: 'Efeito que treme o alvo (personagem, fundo ou texto).', example: 'A Aiko treme de raiva enquanto grita a fala.', tips: ['Ligue a saída do efeito na entrada "efeitos" de quem vai tremer.'], keys: 'tremer vibrar shake' },
  fxPulse: { line: 'Efeito que faz o alvo pulsar (cresce e volta).', example: 'O coração no fundo pulsa durante a confissão.', keys: 'pulsar batida' },
  fxBlur: { line: 'Efeito que desfoca o alvo.', example: 'O fundo fica desfocado durante uma lembrança.', tips: ['Bom para lembranças ou foco em outro personagem.'], keys: 'desfocar borrar blur' },
  fxFloat: { line: 'Efeito que faz o alvo flutuar devagar.', example: 'O fantasma flutua de leve enquanto fala.', keys: 'flutuar boiar sonho' },
  fxGlow: { line: 'Efeito de brilho colorido em volta do alvo.', example: 'Uma aura dourada em volta da deusa quando ela aparece.', keys: 'brilho aura luz glow' },
  fxTint: { line: 'Efeito que tinge o alvo com uma cor.', example: 'Personagens azulados para mostrar que a cena é à noite.', tips: ['Azul escuro para noite; sépia para passado.'], keys: 'tingir cor filtro noite' },
  fxFlash: { line: 'Efeito que pisca o alvo com uma cor.', example: 'O personagem pisca em vermelho quando leva um golpe.', tips: ['Quem joga com "Sem flashes" vê uma cor fixa no lugar da piscada.'], keys: 'piscar flash dano' },
  fxBreathe: { line: 'Efeito que faz o personagem respirar de leve.', example: 'A Aiko respira enquanto espera a resposta, sem ficar congelada.', tips: ['Use intensidade baixa: o movimento deve quase não ser notado.', 'Cada personagem só respira se você ligar o efeito nele.'], keys: 'respirar respiracao vivo parado idle' },
  fxSilhouette: { line: 'Efeito que mostra só o contorno cheio do personagem, em uma cor.', example: 'Um desconhecido aparece como vulto preto antes de ser apresentado.', tips: ['Para revelar, use "Mostrar personagem" de novo sem o efeito.', 'O nome na caixa de fala não muda: use outro nome ou o narrador enquanto for segredo.'], keys: 'silhueta sombra vulto misterio esconder identidade' },
  fxMono: { line: 'Efeito que deixa só este personagem em preto e branco.', example: 'O irmão que já morreu aparece sem cor ao lado dos outros.', tips: ['Para a cena inteira, use "Clima de cor".'], keys: 'preto branco cinza pb sem cor filtro' },
  fxSepia: { line: 'Efeito que deixa só este personagem em tons de foto antiga.', example: 'A avó jovem surge em sépia dentro da sala de hoje.', tips: ['Para a cena inteira, use "Clima de cor".'], keys: 'sepia antigo foto memoria filtro' },
};

export const helpOf = (type: string): NodeHelp | undefined => NODE_HELP[type];

/** normaliza para busca sem acento e sem caixa */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** texto onde a busca procura: nome, sinonimos e a frase do que o node faz (sem acento) */
export const searchText = (type: string, label: string) => {
  const h = helpOf(type);
  return fold(`${label} ${h?.keys ?? ''} ${h?.line ?? ''}`);
};
