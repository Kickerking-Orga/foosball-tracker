import {DOCUMENT} from '@angular/common';
import {effect, inject, Injectable, signal} from '@angular/core';

export type Theme = 'light' | 'dark';

/** Also read by the inline script in index.html, which sets the theme before Angular starts. */
const THEME_KEY = 'kicker.theme';
/** Browser bar colour per theme, matching the page background. */
const BAR_COLORS: Record<Theme, string> = {dark: '#0c0f11', light: '#f2f5f4'};

/** Light or dark design; follows the system setting until the user picks one. */
@Injectable({providedIn: 'root'})
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  readonly theme = signal<Theme>(initialTheme());

  constructor() {
    effect(() => {
      const theme = this.theme();
      this.document.documentElement.dataset['theme'] = theme;
      this.document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', BAR_COLORS[theme]);
    });
  }

  toggle(): void {
    const next: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    this.theme.set(next);
  }
}

function initialTheme(): Theme {
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === 'light' || stored === 'dark') {
    return stored;
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
