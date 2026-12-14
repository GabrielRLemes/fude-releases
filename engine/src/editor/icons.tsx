// Icones do app (Phosphor, escolhido pelo diretor em 14/12). Tudo que e icone no "chrome" sai daqui,
// para trocar o conjunto num lugar so. Inclui um icone por tipo de node (NODE_ICON).

import type { Icon } from '@phosphor-icons/react';
import {
  ArrowBendUpRightIcon,
  ArrowCounterClockwiseIcon,
  ArrowsSplitIcon,
  BookOpenIcon,
  BrainIcon,
  ChartBarIcon,
  ChatCircleTextIcon,
  ClockCounterClockwiseIcon,
  DownloadSimpleIcon,
  DropIcon,
  EraserIcon,
  FeatherIcon,
  FilmSlateIcon,
  FlagBannerIcon,
  FlagCheckeredIcon,
  FloppyDiskIcon,
  GearSixIcon,
  GitForkIcon,
  HeartbeatIcon,
  HourglassIcon,
  HouseIcon,
  ImageIcon,
  LightningIcon,
  PaintBucketIcon,
  PlayIcon,
  PowerIcon,
  SignOutIcon,
  SignpostIcon,
  SmileyIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon,
  StackIcon,
  SunIcon,
  TextAaIcon,
  UserMinusIcon,
  UserPlusIcon,
  VibrateIcon,
  CircleIcon,
  DatabaseIcon,
  BracketsCurlyIcon,
  ChatTextIcon,
  CubeIcon,
  FolderOpenIcon,
  GraphIcon,
  LayoutIcon,
  MonitorPlayIcon,
  SlidersHorizontalIcon,
  SparkleIcon,
  UserIcon,
  WarningIcon,
  FilmStripIcon,
} from '@phosphor-icons/react';
import type { CorePanelId, PanelId } from './layout/model';
import { isLabId, labById } from '../labs/registry';

export const PANEL_ICON: Record<CorePanelId, Icon> = {
  graph: GraphIcon,
  inspector: SlidersHorizontalIcon,
  preview: MonitorPlayIcon,
  palette: CubeIcon,
  chapters: BookOpenIcon,
  characters: UserIcon,
  variables: BracketsCurlyIcon,
  assets: FolderOpenIcon,
  gameUi: LayoutIcon,
  problems: WarningIcon,
  script: ChatTextIcon,
  storyboard: FilmStripIcon,
  generator: SparkleIcon,
};

/** um icone por tipo de node (39); tipo desconhecido cai em CircleIcon */
export const NODE_ICON: Record<string, Icon> = {
  start: FlagBannerIcon,
  scene: FilmSlateIcon,
  jump: ArrowBendUpRightIcon,
  end: FlagCheckeredIcon,
  background: ImageIcon,
  showCharacter: UserPlusIcon,
  hideCharacter: UserMinusIcon,
  expression: SmileyIcon,
  screenEffect: LightningIcon,
  dialogue: ChatCircleTextIcon,
  choice: SignpostIcon,
  textStyle: TextAaIcon,
  setVariable: DatabaseIcon,
  remember: BrainIcon,
  forget: EraserIcon,
  condition: GitForkIcon,
  switch: ArrowsSplitIcon,
  wait: HourglassIcon,
  playAudio: SpeakerHighIcon,
  stopAudio: SpeakerSlashIcon,
  fxShake: VibrateIcon,
  fxPulse: HeartbeatIcon,
  fxBlur: DropIcon,
  fxFloat: FeatherIcon,
  fxGlow: SunIcon,
  fxTint: PaintBucketIcon,
  fxFlash: SparkleIcon,
  gameBoot: PowerIcon,
  mainMenu: HouseIcon,
  newGame: PlayIcon,
  continueGame: ArrowCounterClockwiseIcon,
  loadScreen: DownloadSimpleIcon,
  saveScreen: FloppyDiskIcon,
  settingsScreen: GearSixIcon,
  quitGame: SignOutIcon,
  saveConfig: StackIcon,
  rewindConfig: ClockCounterClockwiseIcon,
  progressConfig: ChartBarIcon,
  hudConfig: LayoutIcon,
};

export function NodeIcon({ type, size = '1.1em' }: { type: string; size?: number | string }) {
  const I = NODE_ICON[type] ?? CircleIcon;
  return <I size={size} className="ph" aria-hidden />;
}

/** icone do painel no tamanho do texto ao redor */
export function PanelIcon({ id, size = '1.15em' }: { id: PanelId; size?: number | string }) {
  const I = isLabId(id) ? (labById(id)?.icon ?? CircleIcon) : PANEL_ICON[id];
  return <I size={size} className="ph" aria-hidden />;
}
