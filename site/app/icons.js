import { s } from './dom.js';

const path = (d, extra) => ['path', { d, ...extra }];
const circle = (cx, cy, r) => ['circle', { cx, cy, r }];
const ellipse = (cx, cy, rx, ry) => ['ellipse', { cx, cy, rx, ry, fill: 'currentColor' }];

export const ICONS = {
  fork: [path('M8 3v6a4 4 0 0 0 8 0V3M12 3v18')],
  spoon: [ellipse(12, 7.5, 3.6, 4.7), path('M12 12v9')],
  wheel: [path('M3 18a9 9 0 0 1 18 0zM12 18V9M12 18 5.6 11.6M12 18l6.4-6.4M12 3v2.5')],
  places: [circle(5.5, 6.5, 2.5), circle(5.5, 17.5, 2.5), path('M12 6.5h9M12 17.5h9')],
  add: [path('M12 4v16M4 12h16')],
  calendar: [path('M4 6h16v14H4zM4 10.5h16M8 3v5M16 3v5')],
  been: [circle(12, 12, 9), path('M8.5 7v2.2a1.6 1.6 0 0 0 3.2 0V7M10.1 7v10M15 11v6'), ellipse(15, 9, 1.2, 2)],
  filter: [path('M3 7h9M18 7h3M3 17h3M12 17h9'), circle(15, 7, 3), circle(9, 17, 3)],
  search: [circle(10.5, 10.5, 6.5), path('m15.5 15.5 5 5')],
  close: [path('m5 5 14 14M19 5 5 19')],
  check: [path('m4 12.5 5.5 5.5L20 6.5')],
  back: [path('m14.5 5-7 7 7 7')],
  next: [path('m9.5 5 7 7-7 7')],
  down: [path('m5 9 7 7 7-7')],
  directions: [path('M5 21V12a3 3 0 0 1 3-3h11M14.5 4.5 19 9l-4.5 4.5')],
  map: [path('M12 21.5c4.5-5 7-8.5 7-12a7 7 0 0 0-14 0c0 3.5 2.5 7 7 12z'), circle(12, 9.5, 2.5)],
  phone: [path('M5 3.5h4l1.5 5-2.2 1.7a13 13 0 0 0 5.5 5.5l1.7-2.2 5 1.5v4a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 3.5 5 1.5 1.5 0 0 1 5 3.5z')],
  link: [path('M13 5h6v6M19 5l-9 9M10 6H5v13h13v-5')],
  share: [path('M12 15V3.5M7.5 8 12 3.5 16.5 8M6 12H4.5v8.5h15V12H18')],
  copy: [path('M9 9h11v11H9zM5.5 15H4V4h11v1.5')],
  edit: [path('M4 20l1-4.5L16.5 4 20 7.5 8.5 19zM14 6.5l3.5 3.5')],
  remove: [path('M4 6.5h16M9 6.5V4h6v2.5M6 6.5 7 20h10l1-13.5M10.5 10.5v5.5M13.5 10.5v5.5')],
  undo: [path('M8.5 4.5 4 9l4.5 4.5M4 9h10a5.5 5.5 0 0 1 0 11h-4')],
  warning: [path('M12 3.5 21.5 20h-19zM12 10v4.5M12 17.2v.1')],
  offline: [path('M3 3l18 18M2.5 9.5a14 14 0 0 1 4-2.6M10.5 5.6a14 14 0 0 1 11 3.9M6 13.5a9 9 0 0 1 4-2.2M15.5 12a9 9 0 0 1 2.5 1.5M12 18.5v.1')],
  clock: [circle(12, 12, 9), path('M12 7v5l3.5 2.5')],
  download: [path('M12 3.5V15M7.5 10.5 12 15l4.5-4.5M4.5 20.5h15')],
  lock: [path('M5 11h14v10H5zM8 11V7.5a4 4 0 0 1 8 0V11M12 15v2.5')],
  busy: [path('M12 3a9 9 0 1 1-9 9')],
};

export const SVG_STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
};

export function icon(name, { size = 24, class: className } = {}) {
  const parts = ICONS[name];
  if (!parts) throw new RangeError(`unknown icon ${name}`);
  return s(
    'svg',
    {
      class: ['icon', `icon-${name}`, className],
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      ...SVG_STROKE,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    parts.map(([tag, attrs]) => s(tag, attrs)),
  );
}
