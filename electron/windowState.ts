import fs from 'node:fs';
import path from 'node:path';

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  bounds: Bounds;
  maximized: boolean;
  backgroundColor: string;
}

export const WINDOW_MIN_WIDTH = 840;
export const WINDOW_MIN_HEIGHT = 580;

export function isWindowBackground(value: unknown): value is string {
  return typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value);
}

function isBounds(value: unknown): value is Bounds {
  if (!value || typeof value !== 'object') return false;
  return ['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(Reflect.get(value, key)));
}

function overlap(bounds: Bounds, area: Bounds): number {
  const width = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
  const height =
    Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
  return width > 0 && height > 0 ? width * height : 0;
}

function fitBounds(bounds: Bounds | undefined, primary: Bounds, areas: Bounds[]): Bounds {
  const best = bounds
    ? areas.reduce(
        (current, area) => (overlap(bounds, area) > overlap(bounds, current) ? area : current),
        primary,
      )
    : primary;
  const width = Math.min(best.width, Math.max(WINDOW_MIN_WIDTH, bounds?.width ?? 1260));
  const height = Math.min(best.height, Math.max(WINDOW_MIN_HEIGHT, bounds?.height ?? 860));
  if (bounds && overlap(bounds, best) > 0) {
    return {
      x: Math.max(best.x, Math.min(bounds.x, best.x + best.width - width)),
      y: Math.max(best.y, Math.min(bounds.y, best.y + best.height - height)),
      width,
      height,
    };
  }
  return {
    x: best.x + Math.floor((best.width - width) / 2),
    y: best.y + Math.floor((best.height - height) / 2),
    width,
    height,
  };
}

export function loadWindowState(file: string, primary: Bounds, areas: Bounds[]): WindowState {
  let saved: Partial<WindowState> | null = null;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      console.warn('无法读取窗口状态', error);
  }
  return {
    bounds: fitBounds(isBounds(saved?.bounds) ? saved.bounds : undefined, primary, areas),
    maximized: saved?.maximized === true,
    backgroundColor: isWindowBackground(saved?.backgroundColor) ? saved.backgroundColor : '#fdfbf7',
  };
}

export function saveWindowState(file: string, state: WindowState): void {
  const temporary = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(temporary, file);
}
