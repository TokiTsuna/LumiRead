import type { ThemeMode } from '@/schemas/reader';

// Concrete M3E palette values let Mermaid derive colors and keep SVG exports self-contained.
const PALETTES = {
  paper: ['#f7f4ee', '#ffe4e8', '#ebe3d5', '#fef0d2', '#1c1917', '#be123c', '#57534e'],
  sepia: ['#efe6d0', '#f7d9b4', '#e3d6ba', '#dce6ce', '#3d3425', '#9a4408', '#5c4f3b'],
  dark: ['#121215', '#5c1125', '#272730', '#3d2c14', '#fafafa', '#fb7185', '#b4b4be'],
  forest: ['#111c17', '#0c4230', '#1c3329', '#1c323d', '#ecfdf5', '#34d399', '#9fd6bf'],
  amber: ['#1c1612', '#523208', '#33271d', '#283320', '#fef3c7', '#fbbf24', '#d9b98c'],
} as const satisfies Record<ThemeMode, readonly string[]>;

export function resolveMermaidTheme(theme: string): ThemeMode {
  return theme === 'sepia' || theme === 'dark' || theme === 'forest' || theme === 'amber'
    ? theme
    : 'paper';
}

export function getMermaidThemeVariables(theme: string) {
  const mode = resolveMermaidTheme(theme);
  const [background, primaryColor, secondaryColor, tertiaryColor, textColor, accent, lineColor] =
    PALETTES[mode];
  return {
    darkMode: mode !== 'paper' && mode !== 'sepia',
    background,
    primaryColor,
    primaryTextColor: textColor,
    primaryBorderColor: accent,
    secondaryColor,
    secondaryTextColor: textColor,
    secondaryBorderColor: lineColor,
    tertiaryColor,
    tertiaryTextColor: textColor,
    tertiaryBorderColor: lineColor,
    textColor,
    lineColor,
    arrowheadColor: lineColor,
    clusterBkg: secondaryColor,
    clusterBorder: lineColor,
    edgeLabelBackground: background,
    noteBkgColor: tertiaryColor,
    noteTextColor: textColor,
    noteBorderColor: lineColor,
    sequenceNumberColor: background,
    stateLabelColor: textColor,
    rowOdd: background,
    rowEven: secondaryColor,
    altSectionBkgColor: background,
    sectionBkgColor: secondaryColor,
    activeTaskBkgColor: tertiaryColor,
    activeTaskBorderColor: accent,
    doneTaskBkgColor: secondaryColor,
    doneTaskBorderColor: lineColor,
    critBkgColor: primaryColor,
    critBorderColor: accent,
    taskTextClickableColor: accent,
    todayLineColor: accent,
    gridColor: lineColor,
    pieStrokeColor: lineColor,
    pieOuterStrokeColor: lineColor,
  };
}
