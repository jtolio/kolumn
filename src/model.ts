// The layout model. Nothing here touches KWin, so tests can drive it with
// plain values standing in for windows.

export type Dir = "left" | "right" | "up" | "down";
export type Side = Dir | "middle";

// A cell's share of its column's height is weight / (sum of the column's weights).
// width is the width of the column the window starts when it leaves a
// column it shares. height is the height the window asked for when it
// opened.
export interface Cell<W> { win: W; weight: number; width: number; height: number }
export interface Column<W> { cells: Cell<W>[]; width: number; focus: number }
// A ribbon's share of its monitor row's height is weight / (sum of the
// weights of the ribbons shown in that row).
// One monitor of the ribbon's row holds a run of columns. anchor is the
// index of the run's first column, or of its last column when right is set.
// screen is that monitor's index among the row's monitors from the left. The
// row's main monitor holds the run when there is no monitor at that index.
export interface Ribbon<W> { columns: Column<W>[]; anchor: number; right: boolean; screen: number; focus: number; weight: number }
// top is the index of the ribbon shown on the first monitor row.
// shown is how many ribbons each monitor row shows at once.
export interface Workspace<W> { ribbons: Ribbon<W>[]; top: number; focus: number; shown: number }

export interface Pos<W> { ribbon: Ribbon<W>; column: Column<W>; r: number; c: number; k: number }

const delta = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;

export const clamp = (i: number, n: number) => Math.max(0, Math.min(i, n - 1));
export interface Weighted { weight: number }
export const total = (items: Weighted[]) => items.reduce((s, c) => s + c.weight, 0);
// A new cell or ribbon gets the mean weight, so the others keep their proportions.
const mean = (items: Weighted[]) => total(items) / items.length || 1;

export const workspace = <W>(shown = 1): Workspace<W> => ({ ribbons: [], top: 0, focus: 0, shown });
const ribbon = <W>(ws: Workspace<W>): Ribbon<W> => ({ columns: [], anchor: 0, right: false, screen: -1, focus: 0, weight: mean(ws.ribbons) });
const column = <W>(cell: Cell<W>): Column<W> => ({ cells: [cell], width: cell.width, focus: 0 });
const focused = <W>(column?: Column<W>) => column?.cells[column.focus]?.win;
export function find<W>(ws: Workspace<W>, win: W): Pos<W> | undefined {
  for (const [r, ribbon] of ws.ribbons.entries()) {
    for (const [c, column] of ribbon.columns.entries()) {
      const k = column.cells.findIndex(cell => cell.win === win);
      if (k >= 0) return { ribbon, column, r, c, k };
    }
  }
}

export function setFocus<W>(ws: Workspace<W>, win: W) {
  const p = find(ws, win);
  if (!p) return;
  ws.focus = p.r;
  p.ribbon.focus = p.c;
  p.column.focus = p.k;
}

// Drops empty columns, and empty ribbons while there are more than ws.shown,
// starting from the bottom. Adds empty ribbons up to ws.shown, so a row
// always has that many to move windows into. Keeps focus indices in range.
function prune<W>(ws: Workspace<W>) {
  for (const ribbon of ws.ribbons) {
    ribbon.columns = ribbon.columns.filter(c => c.cells.length > 0);
    for (const column of ribbon.columns) column.focus = clamp(column.focus, column.cells.length);
    ribbon.focus = clamp(ribbon.focus, ribbon.columns.length);
    ribbon.anchor = clamp(ribbon.anchor, ribbon.columns.length);
  }
  for (let r = ws.ribbons.length - 1; r >= 0 && ws.ribbons.length > ws.shown; r--) {
    if (!ws.ribbons[r].columns.length) ws.ribbons.splice(r, 1);
  }
  while (ws.ribbons.length < ws.shown) ws.ribbons.push(ribbon(ws));
  ws.focus = clamp(ws.focus, ws.ribbons.length);
}

function insertCell<W>(column: Column<W>, k: number, cell: Cell<W>) {
  cell.weight = mean(column.cells);
  column.cells.splice(k, 0, cell);
}

function insertRight<W>(ribbon: Ribbon<W>, cell: Cell<W>) {
  ribbon.columns.splice(ribbon.focus + 1, 0, column(cell));
}

// Takes win's cell out of its column. A window that was alone there
// carries the column's width to its next column, and otherwise the width it
// had before it joined.
function detach<W>(ws: Workspace<W>, win: W) {
  const p = find(ws, win);
  if (!p) return;
  const [cell] = p.column.cells.splice(p.k, 1);
  if (!p.column.cells.length) cell.width = p.column.width;
  return Object.assign(p, { cell });
}

// Sets the width of p's column. The window resized keeps that width when it
// leaves the column.
export function setWidth<W>(p: Pos<W>, width: number) {
  p.column.width = p.column.cells[p.k].width = width;
}

// A column's x and its room, the pixels of height it has. A column with no
// room takes no more windows.
export type Spot<W> = (c: Column<W>) => { x: number; room: number };
const nowhere = () => ({ x: 0, room: 0 });

// The heights a column's windows ask for, added up.
const asked = <W>(c: Column<W>) => c.cells.reduce((s, x) => s + x.height, 0);

// Whether column c can take cell: it is at least as wide as the cell's
// window and its room holds every height its windows and that window ask
// for.
const able = <W>(c: Column<W>, cell: Cell<W>, spot: Spot<W>) => cell.width <= c.width && asked(c) + cell.height <= spot(c).room;

// Puts cell below column c's focused window, with a share of the column in
// proportion to the heights asked for.
function take<W>(c: Column<W>, cell: Cell<W>) {
  cell.weight = (total(c.cells) * cell.height) / asked(c);
  c.cells.splice(c.focus + 1, 0, cell);
}

// Puts cell into ribbon. Of the columns there that can take it, the one
// closest to its width does, and on a tie the one whose x is nearest near.
// When no column can take it, it is a new column right of the ribbon's
// focused column.
function settle<W>(ribbon: Ribbon<W>, cell: Cell<W>, spot: Spot<W>, near: number) {
  const far = (c: Column<W>) => Math.abs(spot(c).x - near), cs = ribbon.columns.filter(c => able(c, cell, spot));
  const c = cs.reduce((a, b) => (b.width < a.width || (b.width === a.width && far(b) < far(a)) ? b : a), cs[0]);
  if (c) take(c, cell);
  else insertRight(ribbon, cell);
}

// Adds win, which asked for the given width and height, to the focused
// ribbon as settle() says, nearest the focused column on a tie. With the
// default height and spot it is always a new column.
export function add<W>(ws: Workspace<W>, win: W, width: number, height = Infinity, spot: Spot<W> = nowhere) {
  prune(ws);
  const ribbon = ws.ribbons[ws.focus], c = ribbon.columns[ribbon.focus];
  settle(ribbon, { win, weight: 1, width, height }, spot, c ? spot(c).x : 0);
}

// Moves win into ribbon r as a new column right of that ribbon's focused
// column.
export function moveTo<W>(ws: Workspace<W>, win: W, r: number) {
  const target = ws.ribbons[r], p = target && detach(ws, win);
  if (!p) return;
  insertRight(target, p.cell);
  prune(ws);
}

// Sets how many ribbons each monitor row shows, at least 1.
export function show<W>(ws: Workspace<W>, shown: number) {
  ws.shown = Math.max(1, shown);
  prune(ws);
}

export function remove<W>(ws: Workspace<W>, win: W) {
  detach(ws, win);
  prune(ws);
}

// The window that focus moves to. Up and down fall through to the next
// ribbon with windows, r, entering its column pick(r) at the cell on the
// side focus comes from.
export function neighbor<W>(ws: Workspace<W>, win: W, dir: Dir, pick: (r: number) => number): W | undefined {
  const p = find(ws, win);
  if (!p) return;
  const [dx, dy] = delta[dir];
  if (dx) return focused(p.ribbon.columns[p.c + dx]);
  let r = p.r + dy;
  while (ws.ribbons[r] && !ws.ribbons[r].columns.length) r += dy;
  const own = p.column.cells[p.k + dy]?.win, next = ws.ribbons[r];
  if (own || !next) return own;
  const column = next.columns[pick(r)];
  return column.cells[dy > 0 ? 0 : column.cells.length - 1].win;
}

// Left and right take win out of a column it shares, into the neighbor
// column on that side when that column can take it, and otherwise into a
// new column between the two. Up and down from a column's end cell move win
// to the next ribbon as settle() says, nearest the column it leaves on a
// tie.
export function move<W>(ws: Workspace<W>, win: W, dir: Dir, spot: Spot<W> = nowhere) {
  const p = find(ws, win);
  if (!p) return;
  const [dx, dy] = delta[dir];
  const cells = p.column.cells, leave = () => detach(ws, win)!.cell;
  if (dx && cells.length > 1) {
    const next = p.ribbon.columns[p.c + dx], cell = leave();
    if (next && able(next, cell, spot)) take(next, cell);
    else p.ribbon.columns.splice(p.c + (dx > 0 ? 1 : 0), 0, column(cell));
  } else if (dx) {
    // A lone window joins the neighbor column at the gap between cells
    // nearest its own center, which is the middle of the column. Ties go
    // down, so a window joining a single cell goes below it.
    const target = p.ribbon.columns[p.c + dx];
    if (!target) return;
    let acc = 0;
    const gaps = [0, ...target.cells.map(c => (acc += c.weight) / total(target.cells))];
    const off = (i: number) => Math.abs(gaps[i] - 0.5);
    insertCell(target, gaps.reduce((best, _, i) => (off(i) <= off(best) + 1e-9 ? i : best), 0), leave());
  } else if (cells[p.k + dy]) {
    [cells[p.k], cells[p.k + dy]] = [cells[p.k + dy], cells[p.k]];
  } else {
    const near = spot(p.column).x, cell = leave();
    let target = ws.ribbons[p.r + dy];
    if (!target) ws.ribbons.splice(dy > 0 ? ws.ribbons.length : 0, 0, target = ribbon(ws));
    settle(target, cell, spot, near);
  }
  prune(ws);
}

// Puts win next to target on the given side, or swaps the two for "middle".
export function drop<W>(ws: Workspace<W>, win: W, target: W, side: Side) {
  const from = find(ws, win), to = find(ws, target);
  if (!from || !to || win === target) return;
  if (side === "middle") {
    const a = from.column.cells[from.k], b = to.column.cells[to.k];
    [a.weight, b.weight, from.column.cells[from.k], to.column.cells[to.k]] = [b.weight, a.weight, b, a];
    return;
  }
  const { cell } = detach(ws, win)!, at = find(ws, target)!;
  if (side === "up" || side === "down") insertCell(at.column, at.k + (side === "down" ? 1 : 0), cell);
  else at.ribbon.columns.splice(at.c + (side === "right" ? 1 : 0), 0, column(cell));
  prune(ws);
}

// Moves weight between items[k] and items[k + dy] so items[k] takes share
// of the items' total. The other items keep their weights.
export function resizePair(items: Weighted[], k: number, dy: number, share: number) {
  const item = items[k], other = items[k + dy];
  if (!other) return;
  const pair = item.weight + other.weight;
  item.weight = Math.min(Math.max(share * total(items), 0.1 * pair), 0.9 * pair);
  other.weight = pair - item.weight;
}

// Grows items[k] by delta pixels, where height is the pixel height of all
// the items together, but not below min pixels or above 90% of height.
// Only its weight changes, so the other items keep their proportions.
export function growShare(items: Weighted[], k: number, delta: number, min: number, height: number) {
  const item = items[k], rest = total(items) - item.weight;
  if (!rest) return;
  const share = Math.min(Math.max(item.weight / total(items) + delta / height, min / height), 0.9);
  item.weight = (share * rest) / (1 - share);
}
