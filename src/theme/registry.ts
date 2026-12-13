// Theme registry. SELF-CONTAINED on purpose: no imports from the app, so another product (I Was There, Millennium Lights) can copy this
// folder and register its own collections without creating a dependency between repositories.
// A theme only supplies VALUES for the semantic tokens below. Components never name a colour, they use var(--token).
// To add a collection: see docs/THEMES.md.
export const TOKENS = [
  'bg', 'surface', 'surface2', 'ink', 'ink2', 'accent', 'accentHover', 'highlight', 'btnBg', 'btnFg', 'line', 'line2', 'focus', 'inputBg',
  'globeBg', 'land', 'outline', 'border', 'density1', 'density2', 'density3', 'selected', 'hover', 'ok', 'warn', 'danger',
] as const;
export type TokenKey = (typeof TOKENS)[number];
export interface Theme {
  id: string; name: string; collection: string; scheme: 'dark' | 'light';
  /** The five colours shown in the picker. For the Backstreet Boys collection these are the five brief colours, in the brief's order. */
  swatches: [string, string, string, string, string];
  tokens: Record<TokenKey, string>;
}
export interface Collection { id: string; name: string; note?: string }
export const COLLECTIONS: Collection[] = [
  { id: 'we-are-here', name: 'We Are Here' },
  { id: 'backstreet-boys', name: 'Backstreet Boys', note: 'Colour palettes only: no covers, photos or official logos.' },
];
export const DEFAULT_THEME = 'original';
export const STORAGE_KEY = 'wah_theme';

export const THEMES: Theme[] = [
  { id: 'original', name: 'We Are Here Original', collection: 'we-are-here', scheme: 'dark',
    swatches: ['#0b1015', '#16222b', '#46d1c0', '#f5b971', '#e9eef2'],
    tokens: { bg: '#0b1015', surface: '#111a21', surface2: '#16222b', ink: '#e9eef2', ink2: '#9fb0bc', accent: '#46d1c0', accentHover: '#7be3d6', highlight: '#f5b971',
      btnBg: '#46d1c0', btnFg: '#062420', line: '#26323b', line2: '#3a4752', focus: '#46d1c0', inputBg: '#0e161c',
      globeBg: '#0b1015', land: '#1a2630', outline: '#0b1015', border: '#3f5160', density1: '#1f5b57', density2: '#2c8f86', density3: '#46d1c0', selected: '#f5b971', hover: '#e9eef2',
      ok: '#6fdc9a', warn: '#f5b971', danger: '#ff8f7a' } },
  { id: 'millennium', name: 'Millennium', collection: 'backstreet-boys', scheme: 'light',
    swatches: ['#FFFFFF', '#DCE4EC', '#7BC8F6', '#3B82B6', '#163A5F'],
    tokens: { bg: '#FFFFFF', surface: '#F4F7FA', surface2: '#DCE4EC', ink: '#163A5F', ink2: '#48627C', accent: '#2A6A9A', accentHover: '#163A5F', highlight: '#8A5A00',
      btnBg: '#163A5F', btnFg: '#FFFFFF', line: '#C9D5E0', line2: '#9FB2C4', focus: '#2A6A9A', inputBg: '#FFFFFF',
      globeBg: '#EAF2F9', land: '#DCE4EC', outline: '#FFFFFF', border: '#93A8BC', density1: '#A5D3F0', density2: '#7BC8F6', density3: '#3B82B6', selected: '#163A5F', hover: '#163A5F',
      ok: '#17703F', warn: '#8A5A00', danger: '#B3261E' } },
  { id: 'black-blue', name: 'Black & Blue', collection: 'backstreet-boys', scheme: 'dark',
    swatches: ['#050507', '#0A1636', '#0047AB', '#2B85FF', '#F8FAFC'],
    tokens: { bg: '#050507', surface: '#0A1636', surface2: '#10214D', ink: '#F8FAFC', ink2: '#A7B6D6', accent: '#4D9AFF', accentHover: '#8DBEFF', highlight: '#9CC4FF',
      btnBg: '#2B85FF', btnFg: '#050507', line: '#1B2D5E', line2: '#2F4684', focus: '#6FB0FF', inputBg: '#070D22',
      globeBg: '#050507', land: '#182B50', outline: '#050507', border: '#38547C', density1: '#2454A0', density2: '#367DD5', density3: '#65B0FF', selected: '#F8FAFC', hover: '#F8FAFC',
      ok: '#6FDC9A', warn: '#F5C26B', danger: '#FF8F8F' } },
  { id: 'backstreets-back', name: 'Backstreet’s Back', collection: 'backstreet-boys', scheme: 'dark',
    swatches: ['#111113', '#8E9092', '#F4F4F2', '#D9A726', '#8B3A2B'],
    tokens: { bg: '#111113', surface: '#19191C', surface2: '#232326', ink: '#F4F4F2', ink2: '#A3A5A7', accent: '#D9A726', accentHover: '#F0C24A', highlight: '#E7B84A',
      btnBg: '#D9A726', btnFg: '#111113', line: '#2C2C30', line2: '#44444A', focus: '#F0C24A', inputBg: '#0D0D0F',
      globeBg: '#111113', land: '#232326', outline: '#111113', border: '#4E4E54', density1: '#6A5320', density2: '#A8821E', density3: '#D9A726', selected: '#F4F4F2', hover: '#F4F4F2',
      ok: '#6FD39A', warn: '#F0C24A', danger: '#E58572' } },
  { id: 'debut', name: 'Debut', collection: 'backstreet-boys', scheme: 'dark',
    swatches: ['#B81D24', '#5E0B10', '#0B0B0D', '#FFFFFF', '#E5B887'],
    tokens: { bg: '#0B0B0D', surface: '#170A0C', surface2: '#25090D', ink: '#FFFFFF', ink2: '#E5B887', accent: '#E5B887', accentHover: '#F4D2AE', highlight: '#F2CBA0',
      btnBg: '#B81D24', btnFg: '#FFFFFF', line: '#3A1519', line2: '#6A262B', focus: '#F2CBA0', inputBg: '#0E0809',
      globeBg: '#0B0B0D', land: '#3D2028', outline: '#0B0B0D', border: '#70414A', density1: '#8A2635', density2: '#C63B48', density3: '#E5B887', selected: '#FFFFFF', hover: '#FFFFFF',
      ok: '#78D69C', warn: '#F5C26B', danger: '#FF9A8A' } },
];
export const themeById = (id: string | null | undefined) => THEMES.find((t) => t.id === id) || THEMES[0];
export const cssVar = (k: TokenKey) => '--' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
