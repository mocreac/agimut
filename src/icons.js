/* The one icon module for every Agimut surface (sidebar, footer toolbar,
 * Design mode panel, comment popover, pins).
 *
 * Only official Phosphor icons, regular weight, from @phosphor-icons/core
 * (MIT). The build reads each SVG file named below and inlines its path data
 * (see scripts/build.mjs, `virtual:phosphor`), so nothing is fetched at
 * runtime. Rules: 256 viewBox, `fill="currentColor"`, one size argument,
 * aria-hidden. Add an icon by adding a semantic name here.
 */
import PHOSPHOR from 'virtual:phosphor';

export const ICONS = {
  // footer toolbar
  comment: 'chat-centered-text',
  draw: 'pencil-simple',
  cursor: 'cursor',
  design: 'compass-tool',
  xray: 'scan',
  freeze: 'pause-circle',
  eraser: 'eraser',
  send: 'paper-plane-tilt',
  copy: 'copy',
  trash: 'trash',
  settings: 'sliders-horizontal',
  close: 'x',
  more: 'dots-three',
  expand: 'caret-up',
  collapse: 'caret-down',
  check: 'check',
  undo: 'arrow-counter-clockwise',
  // sidebar / popover / pins
  grip: 'dots-six-vertical',
  image: 'image',
  arrowUp: 'arrow-up',
  arrowDown: 'arrow-down',
  arrowLeft: 'arrow-left',
  arrowRight: 'arrow-right',
  arrowUpRight: 'arrow-up-right',
  pencil: 'pencil-simple',
  pushPin: 'push-pin',
  pickRef: 'eyedropper-sample',
  // Design mode
  removeEl: 'trash-simple',
  reset: 'arrow-counter-clockwise',
  caret: 'caret-down',
  plus: 'plus',
  minus: 'minus',
  vars: 'swatches',
  eyedropper: 'eyedropper',
  link: 'link-simple',
  unlink: 'link-simple-break',
  sides: 'frame-corners',
  padX: 'arrows-horizontal',
  padY: 'arrows-vertical',
  gap: 'arrows-in-line-horizontal',
  cols: 'columns',
  dist: 'align-center-horizontal',
  position: 'crosshair-simple',
  opacity: 'drop-half',
  radius: 'corners-out',
  fontFamily: 'text-t',
  fontSize: 'text-aa',
  weight: 'text-b',
  leading: 'arrows-out-line-vertical',
  tracking: 'arrows-out-line-horizontal',
  strokeW: 'selection',
  selectMatching: 'selection-all',
  shadow: 'selection-background',
  flowBlock: 'square',
  flowRow: 'arrow-right',
  flowCol: 'arrow-down',
  flowWrap: 'arrow-u-down-left',
  flowGrid: 'squares-four',
  alignLeft: 'text-align-left',
  alignCenter: 'text-align-center',
  alignRight: 'text-align-right',
  alignJustify: 'text-align-justify',
  // Also available by their Phosphor name (pi('rows'), api.icon('bounding-box')).
  'align-center-vertical': 'align-center-vertical',
  'align-left': 'align-left',
  'align-top': 'align-top',
  'align-right': 'align-right',
  'align-bottom': 'align-bottom',
  search: 'magnifying-glass',
  'arrow-bend-down-right': 'arrow-bend-down-right',
  'arrow-elbow-down-left': 'arrow-elbow-down-left',
  'arrows-clockwise': 'arrows-clockwise',
  'bounding-box': 'bounding-box',
  'caret-right': 'caret-right',
  'circle-half': 'circle-half',
  'dots-six': 'dots-six',
  rows: 'rows',
  'rows-plus-bottom': 'rows-plus-bottom',
  'stack-simple': 'stack-simple',
  // Design mode: Figma-style Auto layout / Typography / Appearance / Fill / Stroke
  'grid-four': 'grid-four',
  'arrows-in-line-vertical': 'arrows-in-line-vertical',
  'arrow-line-left': 'arrow-line-left',
  'arrow-line-up': 'arrow-line-up',
  'arrow-line-right': 'arrow-line-right',
  'arrow-line-down': 'arrow-line-down',
  'arrow-line-up-left': 'arrow-line-up-left',
  'arrow-line-up-right': 'arrow-line-up-right',
  'arrow-line-down-left': 'arrow-line-down-left',
  'arrow-line-down-right': 'arrow-line-down-right',
  eye: 'eye',
  'eye-slash': 'eye-slash',
  drop: 'drop',
  checkerboard: 'checkerboard',
  'circles-four': 'circles-four',
  list: 'list',
  ignoreLayout: 'corners-in',
  angle: 'angle',
  wrapFrame: 'stack-plus',
  unwrapFrame: 'stack-minus',
};

export const DEFAULT_SIZE = 16;

// Markup for one icon: `icon('send')`, `icon('caret', 12)`.
export function icon(name, size) {
  const file = ICONS[name] || name;
  const inner = PHOSPHOR[file];
  if (!inner) return '';
  const s = size || DEFAULT_SIZE;
  return '<svg class="pp-ico" data-icon="' + file + '" width="' + s + '" height="' + s +
    '" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false">' + inner + '</svg>';
}

export function iconNames() {
  return Object.values(ICONS);
}
