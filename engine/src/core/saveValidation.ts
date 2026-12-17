// R2.2: um save so e carregavel se tudo o que a retomada precisa ainda existir no projeto.

import { isPlace, isReveal, validTexts } from './text/stageText';
import { CARD_TYPES, validCard } from './cards';
import { transitionOf } from './interpreter';
import { stageMask } from './fx/rules';
import { TARGETS, sides } from './fx/targets';
import { stageLight, stageParticles } from './fx/particles';
import { KEY_LIMITS } from './fx/keys';
import { clampCamera } from './fx/camera';
import { validStageLook } from './fx/look';
import { isHexColor } from './fx/transitions';
import { getDef } from './catalog';
import { findNode } from './graph';
import { resolveMenuAction } from './menu';
import { SAVE_VERSION, type SaveRecord } from './systems/api';
import type { GraphRef, Project, ScreenName } from './types';

const SCREEN_NODE_TYPES: Record<ScreenName, string> = {
  mainMenu: 'mainMenu', load: 'loadScreen', save: 'saveScreen', settings: 'settingsScreen',
  continue: 'continueGame', quit: 'quitGame',
};

const BLOCKER_NODE_TYPES: Record<string, string[]> = {
  dialogue: ['dialogue'],
  choice: ['choice'],
  wait: [...CARD_TYPES.filter(t => t !== 'end'), 'wait', 'scene', 'dialogue', 'background', 'camera', 'moveCharacter', 'animate'], // scene: espera de inicio; dialogue: atraso antes da fala
  end: ['end'],
  error: [],
};

export function validateSaveAgainstProject(save: SaveRecord, project: Project): string | null {
  if (save.saveVersion !== SAVE_VERSION) return `Versão de save ${save.saveVersion} não suportada.`;
  if (save.projectId !== project.meta.projectId) return 'Save de outro projeto.';
  const state = save.state;
  if (!state || state.v !== 1) return 'Estado do save inválido.';
  const validRef = (r: GraphRef) => typeof r?.graphId === 'string' && typeof r.nodeId === 'string';
  if (state.fronts !== undefined) {
    const error = 'Caminho pendente do save inválido.';
    if (!Array.isArray(state.fronts) || !state.fronts.length || state.blocker?.kind === 'end') return error;
    const seen = new Set();
    for (const ref of state.fronts) {
      const found = validRef(ref) && findNode(project, ref);
      if (!found || seen.has(found.node) || (ref.graphId === state.cursor?.graphId && ref.nodeId === state.cursor.nodeId)) return error;
      const def = getDef(found.node.type);
      if (!def || def.pure || def.config) return error;
      seen.add(found.node);
    }
  }
  const validArgs = (args: unknown) => args === undefined || (!!args && typeof args === 'object'
    && !Array.isArray(args) && Object.values(args).every(v => typeof v === 'string'));
  if ((state.lang !== undefined && typeof state.lang !== 'string')
    || (state.sceneRef !== undefined && !validRef(state.sceneRef))
    || !Array.isArray(state.log) || !Array.isArray(state.memories)
    || state.log.some(l => !validRef(l?.ref) || !validArgs(l.args))
    || state.memories.some(m => !validRef(m?.ref) || !validArgs(m.args)))
    return 'Dados de tradução do save inválidos.';
  for (const key of ['particles', 'light', 'mask'] as const) {
    const value = state[key];
    if (value === undefined) continue;
    const source = value?.source;
    const error = key === 'mask' ? 'Máscara do save inválida.' : key === 'particles' ? 'Partículas do save inválidas.' : 'Luz do save inválida.';
    if (!source || typeof source.nodeId !== 'string' || typeof source.graphId !== 'string'
      || findNode(project, source)?.node.type !== (key === 'mask' ? 'sceneMask' : key)) return error;
    // Só compare os campos conhecidos. Nenhum deles pode precisar de correção no carregamento.
    const data: Record<string, unknown> = { ...value };
    const normalized = key === 'particles' ? stageParticles(data, source)
      : key === 'mask' ? stageMask(data, source) : stageLight(data, source);
    const extra = key === 'mask' ? [...sides, 'ease'] : key === 'particles' ? ['assetId', 'direction', 'spin', 'sway', 'opacity'] : [];
    if (normalized && extra.some(k => k in data && !(k in normalized))) return error;
    if (!normalized || Object.entries(normalized).some(([k, v]) => data[k] !== v)) return error;
  }
  if (state.camera !== undefined) {
    const c = state.camera;
    const target = c && clampCamera(c.x, c.y, c.zoom);
    if (!target || target.x !== c.x || target.y !== c.y || target.zoom !== c.zoom)
      return 'Câmera do save inválida.';
  }
  if (state.look !== undefined && !validStageLook(state.look)) return 'Clima de cor do save inválido.';
  if (state.texts !== undefined && (!validTexts(state.texts)
    || state.texts.some(t => {
      const source = findNode(project, t.source);
      return !validArgs(t.args) || (source ? source.node.type !== 'showText' : !project.languages && save.revision === project.meta.revision);
    })))
    return 'Texto na tela do save inválido.';
  if (!Array.isArray(state.characters)) return 'Atores do save inválidos.';
  for (const actor of state.characters) {
    if (!actor || !Array.isArray(actor.effects)) return 'Ator do save inválido.';
    for (const field of ['opacity', 'angle'] as const) {
      const value = actor[field];
      const [min, max] = KEY_LIMITS[field];
      if (value !== undefined && (!Number.isFinite(value) || value < min || value > max))
        return 'Pose do ator do save inválida.';
    }
    if (actor.enter?.kind === 'rule') return 'Transição de ator do save inválida.';
    for (const fx of actor.effects) {
      if (fx?.kind === 'outline' && (!isHexColor(fx.color) || fx.speed !== 1
        || !Number.isFinite(fx.intensity) || fx.intensity < 0 || fx.intensity > 1))
        return 'Contorno do save inválido.';
    }
  }
  if (state.background) for (const [field, spec] of Object.entries(TARGETS.background.fields)) {
    const v = state.background[field as 'x' | 'y' | 'angle' | 'opacity' | 'zoom'];
    if (v !== undefined && (!Number.isFinite(v) || v < spec.limits[0] || v > spec.limits[1])) return 'Fundo do save inválido.';
  }
  const transition = state.background?.transition;
  if (transition?.kind === 'rule') {
    const normalized = transitionOf(transition);
    if (normalized.rule !== transition.rule || normalized.ruleAssetId !== transition.ruleAssetId
      || normalized.soft !== transition.soft || normalized.invert !== transition.invert || normalized.duration !== transition.duration)
      return 'Desenho de transição do save inválido.';
  }
  if (transition?.kind === 'color' && !isHexColor(transition.color)) return 'Cor de transição do save inválida.';
  const b = state.blocker;
  if (b?.kind === 'dialogue' && ((b.reveal !== undefined && !isReveal(b.reveal))
    || (b.place !== undefined && !isPlace(b.place)))) return 'Apresentação da fala do save inválida.';
  if (b?.kind === 'wait' || b?.kind === 'end') {
    const type = b.ref && findNode(project, b.ref)?.node.type;
    if (b.card !== undefined) {
      if (!validCard(b.card) || (b.kind === 'end') !== (b.card.kind === 'end')
        || type !== (b.card.kind === 'title' ? 'titleCard' : b.card.kind)
        || (b.kind === 'wait' && (b.resume === 'self' || !Number.isFinite(b.seconds) || b.seconds < 0)))
        return 'Cartão do save inválido.';
    } else if (b.kind === 'wait' && type && CARD_TYPES.includes(type)) {
      return 'Cartão ausente no save.';
    }
  }
  if (b?.kind === 'screen') {
    if (!b.ref || !validRef(b.ref) || !Array.isArray(b.results)) return 'Tela do save inválida.';
    if (b.buttonId !== undefined) {
      if (typeof b.buttonId !== 'string' || state.cursor?.graphId !== b.ref.graphId || state.cursor.nodeId !== b.ref.nodeId)
        return 'Botão do save inválido.';
      const action = resolveMenuAction(project, b.ref, b.buttonId);
      if (action.kind !== 'screen' || action.block.screen !== b.screen
        || action.block.results.length !== b.results.length
        || !b.results.every((r, i) => r?.id === action.block.results[i]?.id && typeof r.label === 'string'))
        return 'A história mudou: a ação do botão do menu mudou.';
    } else if (b.screen !== 'mainMenu' && findNode(project, b.ref)?.node.type === 'mainMenu') {
      return 'Falta o botão do menu no save.';
    }
  }
  if (save.revision === project.meta.revision) return null;

  const exists = (ref: GraphRef | null | undefined) => !ref || !!findNode(project, ref);
  if (!exists(state.cursor)) return 'A história mudou: o ponto do save não existe mais.';

  if (b) {
    if (b.kind === 'error') return 'Save parado num erro.';
    const found = findNode(project, b.ref);
    if (!found) return 'A história mudou: o ponto do save não existe mais.';
    if (state.cursor?.graphId !== b.ref.graphId || state.cursor.nodeId !== b.ref.nodeId)
      return 'O cursor do save não corresponde ao bloqueante.';
    const types = b.kind === 'screen' ? [b.buttonId !== undefined ? 'mainMenu' : SCREEN_NODE_TYPES[b.screen]] : BLOCKER_NODE_TYPES[b.kind] ?? [];
    if (!types.includes(found.node.type)) return 'A história mudou: o tipo do node do save mudou.';
    if (b.kind === 'choice') {
      const ids = new Set(
        (Array.isArray(found.node.data.options) ? (found.node.data.options as { id: string }[]) : []).map((o) => o.id),
      );
      if (!b.options.every((o) => ids.has(o.id))) return 'A história mudou: opções da escolha foram removidas.';
    }
    if (b.kind === 'screen' && b.buttonId === undefined) {
      const ids = new Set(getDef(found.node.type)?.outputs(found.node.data).map(s => s.id));
      if (!b.results.every(r => ids.has(b.screen === 'mainMenu' ? `out:${r.id}` : r.id)))
        return 'A história mudou: opções da tela foram removidas.';
    }
  }
  const charIds = new Set(project.characters.map((c) => c.id));
  if (!state.characters.every((c) => charIds.has(c.characterId))) return 'A história mudou: personagem em cena foi removido.';
  const varIds = new Set(project.variables.map((v) => v.id));
  if (!Object.keys(state.vars).every((id) => varIds.has(id))) return 'A história mudou: variável do save foi removida.';
  return null;
}
