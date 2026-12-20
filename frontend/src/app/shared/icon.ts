import {Component, computed, input} from '@angular/core';

/** Simple line icons on a 24 x 24 grid, drawn with the current text colour. */
const ICONS = {
  live: 'M2 12h5l3-8 4 16 3-8h5',
  stream: 'M8 8a6 6 0 0 0 0 8 M16 8a6 6 0 0 1 0 8 M5 5a10 10 0 0 0 0 14 M19 5a10 10 0 0 1 0 14 M12 10a2 2 0 1 0 .01 0',
  terminal: 'M4 5l7 7-7 7m9-1h7',
  monitor: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M7 12h10M12 7v10',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.3 9a2.8 2.8 0 1 1 4.2 2.4Q12 12 12 13.5M12 16.5h.01',
  sliders: 'M3 7h5m5 0h8M3 17h8m5 0h5M8 5h5v4H8zM11 15h5v4h-5z',
  arrow: 'M4 19 20 5H10m10 0v10',
  bank: 'M2 19 10 5l11 12m-7 0h7v-7M6 3h8',
  pass: 'M3 12h2m4 0h2m4 0h6m-5-5 5 5-5 5',
  trail: 'M18 8a4 4 0 1 0 .01 0M2 7h8M5 12h5M1 17h9',
  down: 'M5 9l7 7 7-7',
  warning: 'M12 3 2 20h20L12 3zM12 9v4m0 3h.01',
  diary: 'M5 4h11l3 3v13H5z M8 9h8 M8 13h8 M8 17h5',
  progress: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
  games: 'M3 6h18v12H3z M12 6v12 M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M3 10h2v4H3 M19 10h2v4h-2',
  account: 'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8z M4 21c1-4 4-6 8-6s7 2 8 6',
  camera: 'M3 8h4l2-3h6l2 3h4v11H3z M12 17a4 4 0 1 0 0-8a4 4 0 0 0 0 8z',
  video: 'M3 6h13v12H3z M16 10l5-3v10l-5-3',
  image: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M15.5 8.5a1 1 0 1 0 0.01 0',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
  target:
    'M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18z M12 16a4 4 0 1 0 0-8a4 4 0 0 0 0 8z M12 2v4 M12 18v4 M2 12h4 M18 12h4',
  play: 'M7 4l13 8l-13 8z',
  pause: 'M7 4h3v16H7z M14 4h3v16h-3z',
  'frame-back': 'M18 5l-9 7 9 7z M6 5v14',
  'frame-forward': 'M6 5l9 7-9 7z M18 5v14',
  stop: 'M6 6h12v12H6z',
  save: 'M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6',
  rotate: 'M20 12a8 8 0 1 1-2.3-5.7 M20 4v5h-5',
  hand: 'M8 13V6a1.5 1.5 0 0 1 3 0v5 M11 11V4.5a1.5 1.5 0 0 1 3 0V11 M14 11V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7a5 5 0 0 1-4.5-3L4 13.5a1.5 1.5 0 0 1 2.5-1.5L8 14',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  ball: 'M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18z M12 7l4 3-1.5 4.5h-5L8 10z',
  plus: 'M12 5v14 M5 12h14',
  users:
    'M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7z M2.5 20c.8-3.4 3.3-5.5 6.5-5.5s5.7 2.1 6.5 5.5 M16 4.2a3.5 3.5 0 0 1 0 6.6 M18 14.8c2 .7 3.2 2.5 3.5 5.2',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12 M18 6L6 18',
  record: 'M12 17a5 5 0 1 0 0-10a5 5 0 0 0 0 10z',
  replay: 'M4 12a8 8 0 1 0 2.3-5.7 M4 4v5h5 M10 9l5 3-5 3z',
  wand: 'M4 20L15 9 M14 4v3 M18 6h-3 M20 10h-3 M17 2l-1.5 1.5',
  sun: 'M12 16a4 4 0 1 0 0-8a4 4 0 0 0 0 8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
} as const;

export type IconName = keyof typeof ICONS;

@Component({
             selector: 'app-icon',
             host: {class: 'icon', 'aria-hidden': 'true'},
             template: `
               <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()">
                 <svg:path [attr.d]="path()"/>
               </svg>
             `,
           })
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input(22);
  protected readonly path = computed(() => ICONS[this.name()]);
}
