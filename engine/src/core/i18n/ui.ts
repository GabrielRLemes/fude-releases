// Textos da interface do jogo (menus, saves, ajustes, teclas). pt, en e es vem prontos;
// nos outros idiomas o autor traduz as mesmas linhas no painel Tradução (entradas '@ui/<chave>').
// Trechos {assim} sao preenchidos na hora e precisam continuar na traducao.

import type { Project } from '../types';

type Row = readonly [pt: string, en: string, es: string];
const row = (pt: string, en: string, es: string): Row => [pt, en, es];

const TEXTS = {
  language: row('Idioma', 'Language', 'Idioma'),
  // botoes e telas
  back: row('Voltar', 'Back', 'Volver'),
  closeGame: row('Fechar o jogo', 'Close game', 'Cerrar el juego'),
  continue: row('Continuar', 'Continue', 'Continuar'),
  save: row('Salvar', 'Save', 'Guardar'),
  load: row('Carregar', 'Load', 'Cargar'),
  settings: row('Configurações', 'Settings', 'Ajustes'),
  history: row('Histórico', 'History', 'Historial'),
  pause: row('Pausa', 'Paused', 'Pausa'),
  mainMenu: row('Menu principal', 'Main menu', 'Menú principal'),
  hudRewind: row('⏪ Voltar', '⏪ Back', '⏪ Volver'),
  hudAuto: row('Auto', 'Auto', 'Auto'),
  hudSkip: row('Pular', 'Skip', 'Saltar'),
  hudLog: row('Histórico', 'Log', 'Historial'),
  hudQuickSave: row('Salvar rápido', 'Q.Save', 'G. rápido'),
  hudQuickLoad: row('Carregar rápido', 'Q.Load', 'C. rápida'),
  hudSettings: row('Config', 'Settings', 'Ajustes'),
  hudMenu: row('Menu', 'Menu', 'Menú'),
  rewindLabel: row('Voltar uma fala', 'Go back one line', 'Volver una línea'),
  skipLabel: row('Pular o que já foi lido', 'Skip what you have read', 'Saltar lo ya leído'),
  quickSaveLabel: row('Salvar rápido', 'Quick save', 'Guardado rápido'),
  quickLoadLabel: row('Carregar rápido', 'Quick load', 'Carga rápida'),
  // saves
  slot: row('Slot {n}', 'Slot {n}', 'Ranura {n}'),
  slotAuto: row('Auto {n}', 'Auto {n}', 'Auto {n}'),
  slotQuick: row('Salvo rápido', 'Quick save', 'Guardado rápido'),
  slotEmpty: row('vazio', 'empty', 'vacío'),
  slotIncompatible: row('incompatível: {why}', 'not compatible: {why}', 'no compatible: {why}'),
  slotCorrupt: row('corrompido: {why}', 'damaged: {why}', 'dañado: {why}'),
  noRun: row('Nenhuma partida em andamento. Use “Menu” no jogo para voltar aqui com a partida suspensa.', 'No game in progress. Use “Menu” while playing to come back here with your game on hold.', 'No hay partida en curso. Usa “Menú” durante el juego para volver aquí con la partida en pausa.'),
  saved: row('Salvo em {slot}.', 'Saved to {slot}.', 'Guardado en {slot}.'),
  saveFailed: row('Falha ao salvar: {why}', 'Could not save: {why}', 'No se pudo guardar: {why}'),
  loaded: row('Jogo carregado.', 'Game loaded.', 'Partida cargada.'),
  loadFailed: row('Não foi possível carregar: {why}', 'Could not load: {why}', 'No se pudo cargar: {why}'),
  nothingToContinue: row('Nenhum save para continuar.', 'No save to continue from.', 'No hay partida guardada para continuar.'),
  quickSaved: row('Salvo rápido feito.', 'Quick save done.', 'Guardado rápido hecho.'),
  quickLoaded: row('Salvo rápido carregado.', 'Quick load done.', 'Carga rápida hecha.'),
  quickLoadFailed: row('Sem salvo rápido: {why}', 'No quick save: {why}', 'Sin guardado rápido: {why}'),
  progressFailed: row('Progresso não foi salvo: {why}', 'Progress was not saved: {why}', 'No se guardó el progreso: {why}'),
  autosaveFailed: row('O salvamento automático falhou: {why}', 'Autosave failed: {why}', 'Falló el autoguardado: {why}'),
  settingsFailed: row('Configuração não salva: {why}', 'Setting not saved: {why}', 'No se guardó el ajuste: {why}'),
  failed: row('Falha: {why}', 'Failed: {why}', 'Error: {why}'),
  whyUnavailable: row('armazenamento indisponível', 'storage is not available', 'almacenamiento no disponible'),
  whyQuota: row('falta espaço', 'not enough space', 'falta espacio'),
  whyCorrupt: row('os dados estão com defeito', 'the data is damaged', 'los datos están dañados'),
  whyIncompatible: row('feito em outra versão do jogo', 'made in another version of the game', 'hecho en otra versión del juego'),
  whyNotFound: row('não há nada salvo', 'nothing is saved', 'no hay nada guardado'),
  // ajustes
  textSpeed: row('Velocidade do texto', 'Text speed', 'Velocidad del texto'),
  textInstant: row('instantâneo', 'instant', 'instantáneo'),
  textPerSecond: row('{n} car/s', '{n} chars/s', '{n} car/s'),
  autoDelay: row('Tempo do modo auto', 'Auto mode delay', 'Espera del modo auto'),
  textSize: row('Tamanho do texto', 'Text size', 'Tamaño del texto'),
  textSample: row('Assim fica a fala.', 'Lines will look like this.', 'Así se verá el texto.'),
  volumeMaster: row('Volume geral', 'Master volume', 'Volumen general'),
  volumeMusic: row('Música', 'Music', 'Música'),
  volumeSfx: row('Efeitos', 'Sound effects', 'Efectos'),
  volumeVoice: row('Voz', 'Voice', 'Voz'),
  reduceMotion: row('Reduzir movimento', 'Reduce motion', 'Reducir movimiento'),
  reduceMotionTip: row('Para tremores, efeitos em loop e transições animadas', 'Stops shaking, looping effects and animated transitions', 'Detiene temblores, efectos en bucle y transiciones animadas'),
  bySystem: row('ativado pelo sistema', 'turned on by the system', 'activado por el sistema'),
  noFlashes: row('Sem flashes', 'No flashes', 'Sin destellos'),
  noFlashesTip: row('Troca clarões e piscadas por uma cor fixa', 'Replaces flashes and blinking with a steady color', 'Cambia destellos y parpadeos por un color fijo'),
  inReduceMotion: row('incluído em reduzir movimento', 'included in reduce motion', 'incluido en reducir movimiento'),
  solidBox: row('Caixa sólida', 'Solid text box', 'Cuadro sólido'),
  solidBoxTip: row('Fundo opaco e contraste alto na fala e nas escolhas, no lugar do estilo do jogo', 'Opaque background and high contrast for lines and choices, instead of the game style', 'Fondo opaco y alto contraste en diálogos y opciones, en lugar del estilo del juego'),
  plainFont: row('Fonte simples', 'Plain font', 'Letra sencilla'),
  plainFontTip: row('Troca as fontes do jogo por uma fácil de ler', 'Replaces the game fonts with an easy-to-read one', 'Cambia las letras del juego por una fácil de leer'),
  resetProgress: row('Resetar progresso', 'Reset progress', 'Borrar progreso'),
  resetAsk: row('Apagar o progresso (falas vistas e finais) deste jogo?', 'Erase this game’s progress (lines read and endings)?', '¿Borrar el progreso de este juego (líneas leídas y finales)?'),
  erase: row('Apagar', 'Erase', 'Borrar'),
  cancel: row('Cancelar', 'Cancel', 'Cancelar'),
  erased: row('Progresso apagado.', 'Progress erased.', 'Progreso borrado.'),
  progress: row('Progresso: {percent}% · Finais: {endings}', 'Progress: {percent}% · Endings: {endings}', 'Progreso: {percent}% · Finales: {endings}'),
  // teclas
  gameKeys: row('Teclas do jogo', 'Game keys', 'Teclas del juego'),
  keysAdvance: row('Enter ou Espaço', 'Enter or Space', 'Enter o Espacio'),
  keysAdvanceWhat: row('Avançar; escolher o que está marcado', 'Move on; pick what is marked', 'Avanzar; elegir lo marcado'),
  keysMove: row('↑ e ↓', '↑ and ↓', '↑ y ↓'),
  keysMoveWhat: row('Andar pelas opções e botões', 'Move through options and buttons', 'Moverse por opciones y botones'),
  keysPick: row('1 a 9', '1 to 9', '1 a 9'),
  keysPickWhat: row('Pegar a opção direto', 'Pick the option directly', 'Elegir la opción directamente'),
  keysBack: row('← ou PageUp', '← or PageUp', '← o PageUp'),
  keysAutoWhat: row('Ligar ou desligar o Auto', 'Turn Auto on or off', 'Activar o desactivar Auto'),
  keysHideWhat: row('Esconder a interface; qualquer tecla devolve', 'Hide the interface; any key brings it back', 'Ocultar la interfaz; cualquier tecla la devuelve'),
  keysTabWhat: row('Ir aos botões do jogo', 'Go to the game buttons', 'Ir a los botones del juego'),
  keysEscWhat: row('Sair dos botões; pausa; fechar a tela aberta', 'Leave the buttons; pause; close the open screen', 'Salir de los botones; pausa; cerrar la pantalla abierta'),
  keysHelpWhat: row('Esta ajuda', 'This help', 'Esta ayuda'),
  // leitor de tela e avisos
  logLabel: row('Falas até aqui', 'Lines so far', 'Líneas hasta aquí'),
  choice: row('Escolha', 'Choice', 'Elección'),
  silhouette: row('Silhueta', 'Silhouette', 'Silueta'),
  end: row('Fim', 'The end', 'Fin'),
  loading: row('Carregando…', 'Loading…', 'Cargando…'),
  imageSlow: row('A imagem está demorando.', 'The image is taking a while.', 'La imagen está tardando.'),
  tryAgain: row('Tentar de novo', 'Try again', 'Reintentar'),
  goWithout: row('Seguir sem ela', 'Go on without it', 'Seguir sin ella'),
};

export type UiKey = keyof typeof TEXTS;
export const UI_KEYS = Object.keys(TEXTS) as readonly UiKey[];

const COLUMN: Record<string, 0 | 1 | 2> = { pt: 0, en: 1, es: 2 };
const columnOf = (lang: string) => {
  const key = lang.toLowerCase().split(/[-_]/)[0]!;
  return Object.hasOwn(COLUMN, key) ? COLUMN[key] : undefined;
};

/** texto que ja vem pronto neste idioma ("en-GB" usa o "en"); undefined = o autor precisa traduzir */
export function uiBuiltin(lang: string, key: UiKey): string | undefined {
  const column = columnOf(lang);
  return column === undefined ? undefined : TEXTS[key][column];
}

const fill = (text: string, args?: Record<string, string | number>) =>
  args ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(args, name) ? String(args[name]) : whole)) : text;

export type UiText = (key: UiKey, args?: Record<string, string | number>) => string;

/** a interface no idioma do projeto localizado: traducao do autor, texto pronto, idioma base, portugues */
export function uiText(project: Pick<Project, 'languages'>): UiText {
  const languages = project.languages;
  const base = languages?.base ?? 'pt';
  const current = languages?.current ?? base;
  const texts = languages?.list.find((l) => l.id === current)?.texts;
  return (key, args) => {
    const id = `@ui/${key}`;
    const own = texts && Object.hasOwn(texts, id) ? texts[id]?.text : undefined;
    return fill((typeof own === 'string' && own.trim() && own) || uiBuiltin(current, key) || uiBuiltin(base, key) || TEXTS[key][0], args);
  };
}
