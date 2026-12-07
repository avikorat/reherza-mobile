import type { StyleProp, ViewStyle } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';
import type { MaterialIcons } from '@expo/vector-icons';

type Material = keyof typeof MaterialIcons.glyphMap;

// Every icon in the app, by meaning: [SF Symbol on iOS, Material icon on Android].
// One name per meaning keeps the same action on the same glyph on every screen.
export const ICONS = {
  back: ['chevron.backward', 'arrow-back'],
  forward: ['chevron.forward', 'chevron-right'],
  down: ['chevron.down', 'expand-more'],
  up: ['chevron.up', 'expand-less'],
  arrowUp: ['arrow.up', 'arrow-upward'],
  arrowDown: ['arrow.down', 'arrow-downward'],
  more: ['ellipsis', 'more-vert'],
  play: ['play.circle', 'play-circle-outline'],
  pause: ['pause.circle', 'pause-circle-outline'],
  playFill: ['play.fill', 'play-arrow'],
  pauseFill: ['pause.fill', 'pause'],
  mic: ['mic', 'mic'],
  micOff: ['mic.slash', 'mic-off'],
  video: ['video', 'videocam'],
  videoOff: ['video.slash', 'videocam-off'],
  speaker: ['speaker.wave.2', 'volume-up'],
  speakerOff: ['speaker.slash', 'volume-off'],
  eye: ['eye', 'visibility'],
  eyeOff: ['eye.slash', 'visibility-off'],
  doc: ['doc.text', 'description'],
  search: ['magnifyingglass', 'search'],
  info: ['info.circle', 'info-outline'],
  phone: ['iphone', 'smartphone'],
  home: ['house.fill', 'home'],
  library: ['book.fill', 'book'],
  history: ['clock.fill', 'history'],
  settings: ['gearshape.fill', 'settings'],
  plus: ['plus', 'add'],
  minus: ['minus', 'remove'],
  check: ['checkmark', 'check'],
  checkCircle: ['checkmark.circle', 'check-circle-outline'],
  trash: ['trash', 'delete-outline'],
  share: ['square.and.arrow.up', 'share'],
  upload: ['icloud.and.arrow.up', 'cloud-upload'],
  lock: ['lock', 'lock-outline'],
  privacy: ['hand.raised', 'privacy-tip'],
  wifiOff: ['wifi.slash', 'wifi-off'],
  star: ['star', 'star-outline'],
  starFill: ['star.fill', 'star'],
  list: ['list.bullet', 'list'],
  mail: ['envelope', 'mail-outline'],
  theater: ['theatermasks', 'theater-comedy'],
  text: ['textformat', 'text-fields'],
  skip: ['forward.end', 'skip-next'],
  flip: ['arrow.triangle.2.circlepath.camera', 'flip-camera-ios'],
  arrowLeft: ['arrow.left', 'arrow-back'],
  close: ['xmark', 'close'],
  arrowRight: ['arrow.right', 'arrow-forward'],
  redo: ['arrow.counterclockwise', 'replay'],
  warning: ['exclamationmark.triangle', 'warning-amber'],
  card: ['creditcard', 'credit-card'],
  help: ['questionmark.circle', 'help-outline'],
  message: ['bubble.left', 'chat-bubble-outline'],
  logout: ['rectangle.portrait.and.arrow.right', 'logout'],
  hourglass: ['hourglass', 'hourglass-empty'],
  bolt: ['bolt.fill', 'bolt'],
  pencil: ['pencil', 'edit'],
  refresh: ['arrow.clockwise', 'refresh'],
  external: ['arrow.up.right.square', 'open-in-new'],
} as const satisfies Record<string, readonly [SFSymbol, Material]>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}
