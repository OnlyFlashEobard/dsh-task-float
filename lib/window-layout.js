/**
 * Pure placement math for multiple Task float windows.
 *
 * The native helper owns one layered window per process: the host decides
 * where a window starts (or restarts) and the helper clamps that rectangle
 * into the nearest working area. These helpers only compute grid slots; they
 * never touch a window or the filesystem.
 *
 * Logical card metrics mirror native/TaskFloatOverlay.cs (440 x 166 at 96 DPI;
 * the helper scales everything by its reported DPI factor).
 */

const CARD_LOGICAL_WIDTH = 440;
const CARD_LOGICAL_HEIGHT = 166;
const GAP_LOGICAL = 16;
const MARGIN_LOGICAL = 24;
const CASCADE_LOGICAL = 14;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Validate a working-area rectangle from the native helper. */
export function normalizeWorkArea(area) {
  if (!area || typeof area !== 'object') return null;
  const x = finite(area.x);
  const y = finite(area.y);
  const width = finite(area.width);
  const height = finite(area.height);
  if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) return null;
  return { x: Math.trunc(x), y: Math.trunc(y), width: Math.trunc(width), height: Math.trunc(height) };
}

/** A missing or nonsensical scale falls back to 96 DPI (factor 1). */
export function normalizeScale(scale) {
  const value = finite(scale);
  return value !== null && value > 0 ? value : 1;
}

export function cardSize(scale = 1) {
  const factor = normalizeScale(scale);
  return {
    width: Math.round(CARD_LOGICAL_WIDTH * factor),
    height: Math.round(CARD_LOGICAL_HEIGHT * factor),
  };
}

function slotGeometry(workArea, scale) {
  const area = normalizeWorkArea(workArea);
  if (!area) return null;
  const factor = normalizeScale(scale);
  const size = cardSize(factor);
  const gap = Math.round(GAP_LOGICAL * factor);
  const margin = Math.round(MARGIN_LOGICAL * factor);
  const columns = Math.max(1, Math.floor((area.width - 2 * margin + gap) / (size.width + gap)));
  const rows = Math.max(1, Math.floor((area.height - 2 * margin + gap) / (size.height + gap)));
  return { area, factor, size, gap, margin, columns, rows };
}

function slotAt(geometry, index) {
  const col = Math.floor(index / geometry.rows);
  const row = index % geometry.rows;
  return {
    x: geometry.area.x + geometry.area.width - geometry.margin - geometry.size.width - col * (geometry.size.width + geometry.gap),
    y: geometry.area.y + geometry.margin + row * (geometry.size.height + geometry.gap),
  };
}

function clampToArea(point, geometry) {
  const minX = geometry.area.x + geometry.margin;
  const maxX = geometry.area.x + geometry.area.width - geometry.margin - geometry.size.width;
  const minY = geometry.area.y + geometry.margin;
  const maxY = geometry.area.y + geometry.area.height - geometry.margin - geometry.size.height;
  return {
    x: Math.min(Math.max(point.x, Math.min(minX, maxX)), maxX),
    y: Math.min(Math.max(point.y, Math.min(minY, maxY)), maxY),
  };
}

/**
 * Deterministic grid arrangement: fill columns from the right edge to the
 * left, rows top to bottom. Extra windows beyond one full grid repeat the
 * grid in a slightly cascaded layer so they still spread out.
 */
export function arrangeSlots({ count, workArea, scale = 1 }) {
  const n = Math.max(0, Math.trunc(count) || 0);
  const geometry = slotGeometry(workArea, scale);
  if (!geometry) return [];
  const slots = [];
  const perLayer = geometry.columns * geometry.rows;
  for (let index = 0; index < n; index++) {
    const layer = Math.floor(index / perLayer);
    const base = slotAt(geometry, index % perLayer);
    const offset = layer === 0 ? 0 : Math.round(CASCADE_LOGICAL * geometry.factor) * layer;
    slots.push(clampToArea({ x: base.x - offset, y: base.y + offset }, geometry));
  }
  return slots;
}

/** Whether two axis-aligned rectangles overlap (touching edges do not). */
export function rectanglesOverlap(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function validRect(rect) {
  if (!rect || typeof rect !== 'object') return false;
  return ['x', 'y', 'width', 'height'].every(name => finite(rect[name]) !== null) && rect.width > 0 && rect.height > 0;
}

/**
 * First grid slot that does not overlap any occupied rectangle. Returns null
 * when the work area cannot be read or every slot is occupied.
 */
export function nextFreeSlot({ workArea, scale = 1, occupied = [] }) {
  const geometry = slotGeometry(workArea, scale);
  if (!geometry) return null;
  const rects = (Array.isArray(occupied) ? occupied : []).filter(validRect);
  const total = geometry.columns * geometry.rows;
  for (let index = 0; index < total; index++) {
    const slot = slotAt(geometry, index);
    const candidate = { x: slot.x, y: slot.y, width: geometry.size.width, height: geometry.size.height };
    if (!rects.some(rect => rectanglesOverlap(rect, candidate))) return slot;
  }
  return null;
}
