// Turns a workspace into window rectangles in KDE's global coordinates.
// Nothing here touches KWin.

import { clamp, total, type Ribbon, type Side, type Workspace } from "./model.ts";

export interface Rect { x: number; y: number; width: number; height: number }
// monitors is in order from the left. main is the row's monitor that comes
// first in the list passed to rows().
export interface Row { monitors: Rect[]; main: Rect; left: number; right: number; top: number; bottom: number }

// Groups monitors whose vertical ranges overlap into rows, top to bottom.
// monitors is in priority order, most important first.
export function rows(monitors: Rect[]): Row[] {
  const out: Row[] = [];
  for (const m of [...monitors].sort((a, b) => a.y - b.y)) {
    const row = out[out.length - 1];
    if (row && m.y < row.bottom) {
      row.monitors.push(m);
      if (monitors.indexOf(m) < monitors.indexOf(row.main)) row.main = m;
      row.left = Math.min(row.left, m.x);
      row.right = Math.max(row.right, m.x + m.width);
      row.bottom = Math.max(row.bottom, m.y + m.height);
    } else {
      out.push({ monitors: [m], main: m, left: m.x, right: m.x + m.width, top: m.y, bottom: m.y + m.height });
    }
  }
  for (const row of out) row.monitors.sort((a, b) => a.x - b.x);
  return out;
}

// The vertical range a column gets when its ribbon has the band from
// fraction f0 to f1 of each monitor's height. It is the overlap of that band
// on every monitor the column covers, so columns of different ribbons never
// overlap, even across a seam. A column that covers no monitor uses the
// nearest one.
function span(row: Row, x: number, width: number, f0: number, f1: number): [number, number] {
  let ms = row.monitors.filter(m => m.x < x + width && m.x + m.width > x);
  if (!ms.length) {
    const dist = (m: Rect) => Math.abs(m.x + m.width / 2 - (x + width / 2));
    ms = [row.monitors.reduce((a, b) => (dist(a) <= dist(b) ? a : b))];
  }
  return [Math.max(...ms.map(m => m.y + m.height * f0)), Math.min(...ms.map(m => m.y + m.height * f1))];
}

// The monitor that holds the ribbon's run of columns.
const holder = <W>(ribbon: Ribbon<W>, row: Row) => row.monitors[ribbon.screen] ?? row.main;

// The ribbon's run of columns on its monitor, as its first and last index
// and whether it sits toward the right. The run starts at the anchor and takes
// columns to the right while they fit, or to the left when the ribbon is
// flush right. A run that reaches that end of the ribbon also takes columns
// from the other side and then sits toward the other side, unless it is one
// column too wide for the monitor.
function run<W>(ribbon: Ribbon<W>, row: Row): [number, number, boolean] {
  const cs = ribbon.columns;
  let lo = clamp(ribbon.anchor, cs.length), hi = lo, w = cs[lo].width, right = ribbon.right;
  const room = holder(ribbon, row).width;
  const fits = (i: number) => i >= 0 && i < cs.length && w + cs[i].width <= room;
  const grow = () => {
    if (right) while (fits(lo - 1)) w += cs[--lo].width;
    else while (fits(hi + 1)) w += cs[++hi].width;
  };
  grow();
  if (w <= room && (right ? lo === 0 : hi === cs.length - 1)) {
    right = !right;
    grow();
  }
  return [lo, hi, right];
}

// The x of each of the ribbon's columns. Where the run sits on its
// monitor:
//   - A ribbon that fits there entirely is centered.
//   - A run toward the left sits against the left edge. The next column
//     fills the leftover space on the right and hangs off the outer edge.
//   - A run toward the right sits against the right edge, so the previous
//     column fills the left side the same way.
//   - Where the leftover space would face a seam, the columns outside the
//     run start on the next monitor instead, and the run is centered. It
//     stays against its edge when centering would let a column from the
//     other side show past an outer edge.
//   - A column too wide for the monitor sits against the run's edge and
//     crosses the seam on the other side, when there is one.
// A column scrolled in from one side so lines up with that side's edge, and
// a pointer that was on its visible part is still on it. The other columns
// pack outward from the run both ways, and a column that would cross a seam
// moves past it and leaves a blank. Columns may run past the row's outer
// edges. Positions depend only on the run's monitor, anchor and side, never
// on focus.
function xs<W>(ribbon: Ribbon<W>, row: Row): number[] {
  const cs = ribbon.columns, out: number[] = [];
  if (!cs.length) return out;
  const [lo, hi, toRight] = run(ribbon, row), before = lo > 0, after = hi < cs.length - 1;
  const seams = [...row.monitors.map(m => m.x), ...row.monitors.map(m => m.x + m.width)].filter(s => s > row.left && s < row.right);
  const seam = (x: number, w: number) => seams.find(s => x < s && s < x + w);
  const main = holder(ribbon, row), left = main.x, right = left + main.width;
  const outerLeft = !seams.includes(left), outerRight = !seams.includes(right);
  const slack = main.width - cs.slice(lo, hi + 1).reduce((s, c) => s + c.width, 0);
  const edge = toRight ? outerLeft || (after && outerRight) : outerRight || (before && outerLeft);
  const across = slack < 0 && !(toRight ? outerLeft : outerRight);
  out[lo] = left + (across || ((before || after) && edge) ? (toRight ? slack : 0) : slack / 2);
  for (let i = lo + 1; i < cs.length; i++) {
    const end = out[i - 1] + cs[i - 1].width, x = i === hi + 1 && !outerRight ? Math.max(right, end) : end;
    out[i] = i <= hi ? x : seam(x, cs[i].width) ?? x;
  }
  for (let i = lo - 1; i >= 0; i--) {
    const x = (i === lo - 1 && !outerLeft ? Math.min(left, out[i + 1]) : out[i + 1]) - cs[i].width, s = seam(x, cs[i].width);
    out[i] = s === undefined ? x : s - cs[i].width;
  }
  return out;
}

// Row k shows ws.shown ribbons starting at ribbon top + k * ws.shown, and
// group is the ribbons that share ribbon r's row. A ribbon above the rows
// is placed as if it were in the first row's top slot, with the ribbons
// after it, and one below the rows as if it were in the last row's bottom
// slot, with the ribbons before it. Scrolling as little as possible puts a
// ribbon in those slots as it leaves the screen, so it keeps the height it
// last had. shift is how many row heights it sits past that row, which
// stacks the off-screen ribbons against each other away from the screen.
// It is 0 exactly for the ribbons on screen.
export function place<W>(ws: Workspace<W>, rs: Row[], r: number): { k: number; group: Ribbon<W>[]; shift: number } {
  const n = ws.shown, j = r - ws.top, slots = rs.length * n;
  const above = (q: number) => ws.ribbons.slice(q, q + n), below = (q: number) => ws.ribbons.slice(Math.max(0, q - n + 1), q + 1);
  const share = (q: number, group: Ribbon<W>[]) => ws.ribbons[q].weight / total(group);
  let shift = 0;
  if (j < 0) {
    for (let q = r; q < ws.top; q++) shift -= share(q, above(q));
    return { k: 0, group: above(r), shift };
  }
  if (j >= slots) {
    for (let q = ws.top + slots; q <= r; q++) shift += share(q, below(q));
    return { k: rs.length - 1, group: below(r), shift };
  }
  const k = Math.floor(j / n), first = ws.top + k * n;
  return { k, group: ws.ribbons.slice(first, first + n), shift };
}

// The fractions of its row's height, from the top, that a ribbon's band
// covers among the ribbons it shares the row with.
function band<W>(group: Ribbon<W>[], ribbon: Ribbon<W>): [number, number] {
  const f0 = total(group.slice(0, group.indexOf(ribbon))) / total(group);
  return [f0, f0 + ribbon.weight / total(group)];
}

// The shown ribbon whose band on the monitor under p contains p, if any.
export function ribbonAt<W>(ws: Workspace<W>, rs: Row[], p: { x: number; y: number }): number | undefined {
  for (let r = 0; r < ws.ribbons.length; r++) {
    const { k, group, shift } = place(ws, rs, r), [f0, f1] = band(group, ws.ribbons[r]);
    if (shift) continue;
    const m = rs[k]?.monitors.find(m => p.x >= m.x && p.x < m.x + m.width);
    if (m && p.y >= m.y + m.height * f0 && p.y < m.y + m.height * f1) return r;
  }
}

// Each ribbon takes its weighted band of its row's height.
export function layout<W>(ws: Workspace<W>, rs: Row[]): Map<W, Rect> {
  const out = new Map<W, Rect>();
  if (!rs.length) return out;
  ws.ribbons.forEach((ribbon, r) => {
    const { k, group, shift } = place(ws, rs, r), row = rs[k];
    const dy = shift * (row.bottom - row.top);
    const [f0, f1] = band(group, ribbon), x = xs(ribbon, row);
    ribbon.columns.forEach((column, c) => {
      const [top, bottom] = span(row, x[c], column.width, f0, f1);
      const at = (acc: number) => Math.round(top + ((bottom - top) * acc) / total(column.cells));
      let acc = 0;
      for (const cell of column.cells) {
        const y = at(acc);
        acc += cell.weight;
        out.set(cell.win, { x: Math.round(x[c]), y: y + dy, width: column.width, height: at(acc) - y });
      }
    });
  });
  return out;
}

// The index of ribbon r's column whose center is horizontally nearest
// win's center.
export function nearest<W>(ws: Workspace<W>, rs: Row[], win: W, r: number): number {
  const rects = layout(ws, rs), center = (w: W) => rects.get(w)!.x + rects.get(w)!.width / 2;
  const cols = ws.ribbons[r].columns, d = (c: number) => Math.abs(center(cols[c].cells[0].win) - center(win));
  return cols.reduce((c0, _, c) => (d(c) < d(c0) ? c : c0), 0);
}

// Scrolls as little as possible so the focused ribbon is shown. Then, if
// the focused column is not fully inside its row, it becomes the anchor of a
// run against the outer edge it is cut off at or lies beyond, on the monitor
// at that edge. A column too wide for that monitor crosses the seam to the
// next one, unless hover says the pointer is on the focused window: pointing
// at a window only moves it when that shows it whole on its monitor. A fully
// visible focused column moves nothing, and neither does one wider than the
// whole row that is already alone in the run. Scrolling never goes past the
// last ribbon, so closing one at the end pulls the rest back.
export function scroll<W>(ws: Workspace<W>, rs: Row[], hover = false) {
  const ribbon = ws.ribbons[ws.focus];
  if (!ribbon || !rs.length) return;
  const slots = rs.length * ws.shown;
  ws.top = Math.max(0, Math.min(ws.focus, Math.max(ws.top, ws.focus - slots + 1), ws.ribbons.length - slots));
  if (!ribbon.columns.length) return;
  const row = rs[place(ws, rs, ws.focus).k], f = ribbon.focus, w = ribbon.columns[f].width;
  const x = xs(ribbon, row)[f], [lo, hi] = run(ribbon, row);
  if ((x >= row.left && x + w <= row.right) || (w > row.right - row.left && f >= lo && f <= hi)) return;
  const right = x >= row.left, screen = right ? row.monitors.length - 1 : 0;
  if (hover && w > row.monitors[screen].width) return;
  [ribbon.screen, ribbon.anchor, ribbon.right] = [screen, f, right];
}

export const within = (r: Rect, p: { x: number; y: number }) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;

// The window under p, other than skip, and which part of it p is in. The
// outer quarter nearest p picks a side, and anything else is the middle.
// Over empty space, it is the nearest window level with p, on the side
// facing p, so a drop there makes a new column next to that window. Over
// skip's own cell, it is nothing, so the window stays where it was.
export function hit<W>(rects: Map<W, Rect>, p: { x: number; y: number }, skip: W): [W, Side] | undefined {
  const own = rects.get(skip);
  if (own && within(own, p)) return;
  let near: [W, Side] | undefined, best = Infinity;
  for (const [win, r] of rects) {
    const fx = (p.x - r.x) / r.width, fy = (p.y - r.y) / r.height;
    if (win === skip || fy < 0 || fy >= 1) continue;
    if (fx >= 0 && fx < 1) {
      const sides: [Side, number][] = [["left", fx], ["right", 1 - fx], ["up", fy], ["down", 1 - fy]];
      const [side, d] = sides.reduce((a, b) => (b[1] < a[1] ? b : a));
      return [win, d < 0.25 ? side : "middle"];
    }
    const d = fx < 0 ? r.x - p.x : p.x - (r.x + r.width);
    if (d < best) [near, best] = [[win, fx < 0 ? "left" : "right"], d];
  }
  return near;
}
