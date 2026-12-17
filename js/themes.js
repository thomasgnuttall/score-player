/**
 * Themes, switched by clicking the title.
 *
 * Two palettes from the Pitch Visualiser (pvis): Academic (default) and
 * NiGHTS. Each one adds
 * score-specific colours: paper, ink, the selection colour and the colour of
 * notes as they sound.
 */

export const THEMES = [
  {
    id: 'academic',
    name: 'Academic',
    css: {
      '--bg0': '#f5f5f5',
      '--bg1': '#e8e8e8',
      '--bg2': '#dcdcdc',
      '--nights': '#4a6fa5',
      '--teal': '#2c5282',
      '--coral': '#c53030',
      '--gold': '#2c5282',
      '--text': '#1a1a2e',
      '--text-muted': '#6b7280',
      '--border': 'rgba(74, 111, 165, 0.20)',
      '--glow-p': 'rgba(74, 111, 165, 0.10)',
      '--glow-t': 'rgba(44, 82, 130, 0.10)',
      '--glow-c': 'rgba(197, 48, 48, 0.10)',
      '--paper': '#ffffff',
      '--ink': '#1a1a2e',
      '--sel': '#2c5282',
      '--play': '#c53030',
      '--bar-sel': 'rgba(44, 82, 130, 0.08)',
      '--bar-sel-stroke': 'rgba(44, 82, 130, 0.30)',
      '--bar-now': 'rgba(197, 48, 48, 0.05)',
      '--rubber': 'rgba(44, 82, 130, 0.08)',
    },
    atmosphere: false,
    starfield: false,
  },
  {
    id: 'nights',
    name: 'NiGHTS',
    css: {
      '--bg0': '#030027',
      '--bg1': '#0d0040',
      '--bg2': '#1a0060',
      '--nights': '#9b4fd1',
      '--teal': '#59c3c3',
      '--coral': '#f45b69',
      '--gold': '#ffd700',
      '--text': '#e8d5ff',
      '--text-muted': '#7b5fa0',
      '--border': 'rgba(155, 79, 209, 0.25)',
      '--glow-p': 'rgba(155, 79, 209, 0.35)',
      '--glow-t': 'rgba(89, 195, 195, 0.35)',
      '--glow-c': 'rgba(244, 91, 105, 0.35)',
      // score
      '--paper': '#06001e',
      '--ink': '#e8d5ff',
      '--sel': '#59c3c3',
      '--play': '#f45b69',
      '--bar-sel': 'rgba(89, 195, 195, 0.10)',
      '--bar-sel-stroke': 'rgba(89, 195, 195, 0.35)',
      '--bar-now': 'rgba(255, 215, 0, 0.08)',
      '--rubber': 'rgba(89, 195, 195, 0.10)',
    },
    atmosphere: true,
    starfield: true,
  },
];

const STORAGE_KEY = 'score-player-theme-v2';
let index = 0;

export function applyTheme(i) {
  index = ((i % THEMES.length) + THEMES.length) % THEMES.length;
  const theme = THEMES[index];
  const root = document.documentElement;
  for (const [prop, value] of Object.entries(theme.css)) root.style.setProperty(prop, value);
  document.body.classList.toggle('no-atmosphere', !theme.atmosphere);
  document.body.classList.toggle('no-starfield', !theme.starfield);
  try { localStorage.setItem(STORAGE_KEY, theme.id); } catch { /* private mode */ }
  return theme;
}

export function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* private mode */ }
  const i = Math.max(0, THEMES.findIndex((t) => t.id === saved));
  return applyTheme(i);
}

export function cycleTheme() {
  return applyTheme(index + 1);
}
