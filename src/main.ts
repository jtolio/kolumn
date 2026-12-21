// The KWin adapter. It wires KWin signals and shortcuts to the model and
// writes the computed rectangles back to windows. Layout rules live in
// model.ts and geometry.ts.

import * as model from "./model.ts";
import { hit, layout, nearest, place, ribbonAt, rows, scroll, within, type Rect } from "./geometry.ts";

// The parts of KWin's scripting API used here. See kwin/src/window.h and
// kwin/src/scripting/workspace_wrapper.h.
interface Signal<A extends unknown[] = []> { connect(f: (...args: A) => void): void }
interface Desktop { id: string }
interface Win {
  managed: boolean; normalWindow: boolean; dialog: boolean; popupWindow: boolean; opacity: number; moveableAcrossScreens: boolean;
  captionNormal: string;
  minimized: boolean; fullScreen: boolean; maximizeMode: number; move: boolean; resize: boolean;
  frameGeometry: Rect; minSize: { width: number; height: number }; desktops: Desktop[];
  minimizedChanged: Signal; desktopsChanged: Signal; frameGeometryChanged: Signal;
  interactiveMoveResizeStarted: Signal; interactiveMoveResizeFinished: Signal;
}
declare const workspace: {
  activeWindow: Win | null; currentDesktop: Desktop; screenOrder: object[]; cursorPos: { x: number; y: number };
  windowList(): Win[]; clientArea(option: number, output: object, desktop: Desktop): Rect;
  windowAdded: Signal<[Win]>; windowRemoved: Signal<[Win]>; windowActivated: Signal<[Win]>;
  screensChanged: Signal; screenOrderChanged: Signal; virtualScreenGeometryChanged: Signal;
};
declare const KWin: { MaximizeArea: number; ElectricLeft: number; ElectricRight: number; ElectricTop: number; ElectricBottom: number };
declare function registerShortcut(name: string, text: string, keys: string, f: () => void): void;
declare function registerScreenEdge(edge: number, f: () => void): void;
declare function readConfig(key: string, fallback: unknown): unknown;

// One workspace per virtual desktop, keyed by desktop id.
interface Space { desktop: Desktop; ws: model.Workspace<Win> }
const spaces = new Map<string, Space>();
const home = new Map<Win, Space>();

const copy = (r: Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height });

// Settings from the kolumn settings page in System Settings, read once when
// kolumn starts. GAP is the space between neighboring windows. Each window
// is inset from its cell by half of it on every side, so a cell is GAP
// larger than its window. RIBBONS is how many ribbons each monitor row of a
// new workspace shows.
const GAP = Number(readConfig("Gap", 6));
const RIBBONS = Math.max(1, Number(readConfig("Ribbons", 1)));
const inset = (r: Rect): Rect => ({ x: r.x + GAP / 2, y: r.y + GAP / 2, width: r.width - GAP, height: r.height - GAP });
// screenOrder lists monitors by priority, with the primary monitor first.
const rowsOf = (desktop: Desktop) => rows(workspace.screenOrder.map(o => copy(workspace.clientArea(KWin.MaximizeArea, o, desktop))));

// The pixel height of a column, from the rectangles of its windows.
const tall = (rects: Map<Win, Rect>, column: model.Column<Win>) => column.cells.reduce((h, c) => h + rects.get(c.win)!.height, 0);

// Each column's x and, when it is fully inside its row, its pixel height,
// for model.add() and model.move() to pick a column with.
function spots({ desktop, ws }: Space): model.Spot<Win> {
  const rs = rowsOf(desktop), rects = layout(ws, rs);
  return column => {
    const r = rects.get(column.cells[0].win)!, row = rs[place(ws, rs, ws.ribbons.findIndex(q => q.columns.includes(column))).k];
    return { x: r.x, room: r.x >= row.left && r.x + r.width <= row.right ? tall(rects, column) : 0 };
  };
}

// A window on all desktops has no desktops listed and joins the current one.
// height is the height it asked for when it opened, with the gap. It opens
// in a column of the focused ribbon that has room for it, or right of the
// focused window, as model.add() says. KWin activates a new window before
// it emits windowAdded, but refresh() only moves focus to windows kolumn
// tiles, so that is still the window that had focus before.
function add(w: Win, height: number) {
  if (w.minimized) return;
  const desktop = w.desktops[0] ?? workspace.currentDesktop;
  let s = spaces.get(desktop.id);
  if (!s) spaces.set(desktop.id, (s = { desktop, ws: model.workspace(RIBBONS) }));
  model.add(s.ws, w, w.frameGeometry.width + GAP, height, spots(s));
  home.set(w, s);
}

function remove(w: Win) {
  const s = home.get(w);
  if (s) model.remove(s.ws, w);
  home.delete(w);
}

// Scrolls to the active window, then places every tiled window except
// fullscreen and maximized ones, which KWin sizes itself, and one being
// dragged, which the user is placing. Its own writes
// emit frameGeometryChanged, which track() connects back to it, so it
// ignores calls made while it runs.
let refreshing = false;
function refresh() {
  if (refreshing) return;
  refreshing = true;
  const active = workspace.activeWindow, s = active && home.get(active);
  if (s) {
    model.setFocus(s.ws, active);
    const rs = rowsOf(s.desktop);
    scroll(s.ws, rs, within(layout(s.ws, rs).get(active)!, workspace.cursorPos));
  }
  for (const { desktop, ws } of spaces.values()) {
    for (const [w, r] of layout(ws, rowsOf(desktop))) {
      if (!w.fullScreen && !w.maximizeMode && !w.move && !w.resize) w.frameGeometry = inset(r);
    }
  }
  refreshing = false;
}

// With no window at the pointer's height, a drop into an empty ribbon moves
// the window there.
function dropped(s: Space, w: Win) {
  const rs = rowsOf(s.desktop), p = workspace.cursorPos, target = hit(layout(s.ws, rs), p, w);
  if (target) return model.drop(s.ws, w, ...target);
  const r = ribbonAt(s.ws, rs, p);
  if (r !== undefined && !s.ws.ribbons[r].columns.length) model.moveTo(s.ws, w, r);
}

// KWin resizes from the edge nearest the grab point. A moved left or right
// edge sets the column width. A moved top or bottom edge moves the split
// with the neighbor cell on that side, or, with no cell there, with the
// neighbor ribbon shown in the same row.
function resized(s: Space, w: Win, start: Rect) {
  const p = model.find(s.ws, w), g = w.frameGeometry;
  if (!p) return;
  if (g.width !== start.width) model.setWidth(p, g.width + GAP);
  const dy = g.y !== start.y ? -1 : g.y + g.height !== start.y + start.height ? 1 : 0;
  if (!dy) return;
  const [items, k, size, height] = vertical(s, p, !!p.column.cells[p.k + dy]);
  chosen(s, p, () => model.resizePair(items, k, dy, (size + g.height - start.height) / height));
}

// Runs a change the user made to the height of p's window. If the window's
// height changed, that is the height it asks for from now on, in place of
// the one it opened with. The other windows keep theirs, whatever height
// the change left them.
function chosen(s: Space, p: model.Pos<Win>, change: () => void) {
  const cell = p.column.cells[p.k], height = () => layout(s.ws, rowsOf(s.desktop)).get(cell.win)!.height, was = height();
  change();
  if (height() !== was) cell.height = height();
}

// What a vertical resize of p's window changes: the cells of its column,
// or the ribbons shown in its row. Returns those items, the index of the
// window's own item, that item's height, and all the items' height, in
// pixels at the window's column.
function vertical(s: Space, p: model.Pos<Win>, cells: boolean): [model.Weighted[], number, number, number] {
  const rs = rowsOf(s.desktop), rects = layout(s.ws, rs);
  const height = tall(rects, p.column);
  if (cells) return [p.column.cells, p.k, rects.get(p.column.cells[p.k].win)!.height, height];
  const { group } = place(s.ws, rs, p.r);
  return [group, group.indexOf(p.ribbon), height, (height * model.total(group)) / p.ribbon.weight];
}

// KWin's own windows, such as decoration button tooltips, report type
// Normal, but their Qt popup flag marks them as popups. Fully transparent
// windows, such as the Xwayland Video Bridge's, are never seen. Layer-shell
// windows, such as the lock and logout screens, can report type Normal
// too, but KWin never moves them. wl-copy and wl-paste older than 2.3.0
// cannot reach the clipboard unless they hold keyboard focus, so they open
// a transparent 1x1 window titled "wl-clipboard" and close it once focused.
function track(w: Win) {
  if (!(w.managed && (w.normalWindow || w.dialog) && !w.popupWindow && w.opacity > 0 && w.moveableAcrossScreens)) return;
  if (w.captionNormal === "wl-clipboard") return;
  let start: Rect, moving: boolean;
  // The window has not been placed yet, so this is the height it asked for.
  const height = w.frameGeometry.height + GAP;
  const rehome = () => { remove(w); add(w, height); refresh(); };
  w.minimizedChanged.connect(rehome);
  w.desktopsChanged.connect(rehome);
  // A window's geometry can change without kolumn writing it. The client
  // can resize or move itself, leaving maximized or fullscreen restores an
  // old geometry, and on Wayland a write that changes the size only lands
  // when the client redraws, even when a later write has asked for
  // something else since. Placing everything again corrects it. A window
  // being dragged is left alone until the drag finishes.
  w.frameGeometryChanged.connect(() => { if (!w.move && !w.resize) refresh(); });
  w.interactiveMoveResizeStarted.connect(() => { start = copy(w.frameGeometry); moving = w.move; });
  w.interactiveMoveResizeFinished.connect(() => {
    const s = home.get(w);
    if (s) moving ? dropped(s, w) : resized(s, w, start);
    refresh();
  });
  add(w, height);
}

function withActive(f: (s: Space, w: Win) => void) {
  const w = workspace.activeWindow, s = w && home.get(w);
  if (w && s) f(s, w);
}

// Focus moves by Meta+arrow or by pushing the pointer into the matching
// outer screen edge. KWin's Screen Edges settings set the edge delays.
const keys = { left: "Left", right: "Right", up: "Up", down: "Down" } as const;
const edges = { left: KWin.ElectricLeft, right: KWin.ElectricRight, up: KWin.ElectricTop, down: KWin.ElectricBottom };
for (const dir of Object.keys(keys) as model.Dir[]) {
  const focus = () => withActive((s, w) => {
    const rs = rowsOf(s.desktop), next = model.neighbor(s.ws, w, dir, r => nearest(s.ws, rs, w, r));
    if (next) workspace.activeWindow = next;
  });
  registerShortcut(`kolumn focus ${dir}`, `kolumn: Focus ${keys[dir]}`, `Meta+${keys[dir]}`, focus);
  registerScreenEdge(edges[dir], focus);
  registerShortcut(`kolumn move ${dir}`, `kolumn: Move ${keys[dir]}`, `Meta+Shift+${keys[dir]}`, () =>
    withActive((s, w) => { model.move(s.ws, w, dir, spots(s)); refresh(); }));
}

// Resizing steps by STEP pixels. Height resizes the window's cell, or its
// ribbon when the window is alone in its column. These shortcuts and the
// ribbon count ones have no default keys. Assign them in System Settings.
const STEP = 100;
for (const axis of ["width", "height"] as const) {
  for (const [verb, delta] of [["Increase", STEP], ["Decrease", -STEP]] as const) {
    registerShortcut(`kolumn ${verb.toLowerCase()} ${axis}`, `kolumn: ${verb} Window ${axis[0].toUpperCase() + axis.slice(1)}`, "", () =>
      withActive((s, w) => {
        const p = model.find(s.ws, w);
        if (!p) return;
        if (axis === "width") model.setWidth(p, Math.max(p.column.width + delta, w.minSize.width + GAP));
        else {
          const [items, k, , height] = vertical(s, p, p.column.cells.length > 1);
          chosen(s, p, () => model.growShare(items, k, delta, w.minSize.height + GAP, height));
        }
        refresh();
      }));
  }
}

// How many ribbons each monitor row shows, at least 1.
for (const [verb, delta] of [["More", 1], ["Fewer", -1]] as const) {
  registerShortcut(`kolumn ${verb.toLowerCase()} ribbons`, `kolumn: Show ${verb} Ribbons`, "", () =>
    withActive(s => { model.show(s.ws, s.ws.shown + delta); refresh(); }));
}

workspace.windowAdded.connect(w => { track(w); refresh(); });
workspace.windowRemoved.connect(w => { remove(w); refresh(); });
workspace.windowActivated.connect(refresh);
workspace.screensChanged.connect(refresh);
workspace.screenOrderChanged.connect(refresh);
workspace.virtualScreenGeometryChanged.connect(refresh);
workspace.windowList().forEach(track);
refresh();
