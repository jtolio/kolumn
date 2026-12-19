import { test } from "node:test";
import assert from "node:assert/strict";
import * as m from "../src/model.ts";

// Renders a workspace as ribbons of columns of window names, e.g. [[["a"], ["b", "c"]]].
const shape = (ws: m.Workspace<string>) => ws.ribbons.map(r => r.columns.map(c => c.cells.map(cell => cell.win)));
const weights = (ws: m.Workspace<string>, r: number, c: number) => ws.ribbons[r].columns[c].cells.map(cell => cell.weight);

// One ribbon per row unless a test says otherwise, so empty ribbons kept
// for the row's minimum don't show up in shapes.
function build(...wins: string[]) {
  const ws = m.workspace<string>();
  ws.shown = 1;
  for (const w of wins) {
    m.add(ws, w, 100);
    m.setFocus(ws, w);
  }
  return ws;
}

test("new windows open right of the focused column", () => {
  const ws = build("a", "b");
  m.setFocus(ws, "a");
  m.add(ws, "c", 100);
  assert.deepEqual(shape(ws), [[["a"], ["c"], ["b"]]]);
});

test("removing a cell keeps the other weights", () => {
  const ws = build("a", "b", "c");
  m.drop(ws, "b", "a", "down");
  m.drop(ws, "c", "b", "down");
  const cells = ws.ribbons[0].columns[0].cells;
  cells[0].weight = 1; cells[1].weight = 2; cells[2].weight = 3;
  m.remove(ws, "a");
  assert.deepEqual(shape(ws), [[["b", "c"]]]);
  assert.deepEqual(weights(ws, 0, 0), [2, 3]);
});

test("a new cell gets the mean weight", () => {
  const ws = build("a", "b", "c");
  m.drop(ws, "b", "a", "down");
  ws.ribbons[0].columns[0].cells[1].weight = 3;
  m.drop(ws, "c", "b", "up");
  assert.deepEqual(weights(ws, 0, 0), [1, 2, 3]);
});

test("removing the last window of a column or ribbon removes it", () => {
  const ws = build("a", "b");
  m.move(ws, "b", "down");
  assert.deepEqual(shape(ws), [[["a"]], [["b"]]]);
  m.remove(ws, "b");
  assert.deepEqual(shape(ws), [[["a"]]]);
});

const anywhere = () => 0;

test("focus moves between columns and stops at the ends", () => {
  const ws = build("a", "b");
  assert.equal(m.neighbor(ws, "a", "right", anywhere), "b");
  assert.equal(m.neighbor(ws, "b", "right", anywhere), undefined);
  assert.equal(m.neighbor(ws, "a", "left", anywhere), undefined);
});

test("focus up and down falls through to the next ribbon, entering at the near cell", () => {
  const ws = build("a", "b", "c");
  m.drop(ws, "b", "a", "down");
  m.move(ws, "c", "down");
  assert.deepEqual(shape(ws), [[["a", "b"]], [["c"]]]);
  assert.equal(m.neighbor(ws, "a", "down", anywhere), "b");
  assert.equal(m.neighbor(ws, "b", "down", anywhere), "c");
  assert.equal(m.neighbor(ws, "c", "up", anywhere), "b");
  assert.equal(m.neighbor(ws, "c", "down", anywhere), undefined);
});

test("moving between ribbons enters the column pick chooses", () => {
  const ws = build("a", "b", "c", "d");
  m.move(ws, "d", "down");
  m.setFocus(ws, "a");
  // Ribbon 0 has columns a, b, c. pick chooses b, though a was focused last.
  assert.equal(m.neighbor(ws, "d", "up", r => (r === 0 ? 1 : 0)), "b");
});

test("moving sideways out of a shared column makes a new column on that side", () => {
  const ws = build("a", "b");
  m.drop(ws, "b", "a", "down");
  m.move(ws, "b", "left");
  assert.deepEqual(shape(ws), [[["b"], ["a"]]]);
});

test("moving a lone window sideways into one cell goes below it", () => {
  const ws = build("a", "b");
  m.move(ws, "b", "left");
  assert.deepEqual(shape(ws), [[["a", "b"]]]);
});

test("moving a lone window sideways takes the gap nearest the middle, ties going down", () => {
  const join = (...weights: number[]) => {
    const ws = build("x", ...weights.map((_, i) => `c${i}`));
    weights.forEach((w, i) => {
      if (i > 0) m.drop(ws, `c${i}`, `c${i - 1}`, "down");
      ws.ribbons[0].columns[1].cells[i].weight = w;
    });
    m.move(ws, "x", "right");
    return shape(ws)[0][0];
  };
  assert.deepEqual(join(1), ["c0", "x"]);
  assert.deepEqual(join(1, 1), ["c0", "x", "c1"]);
  assert.deepEqual(join(1, 1, 1), ["c0", "c1", "x", "c2"]);
  assert.deepEqual(join(1, 2), ["c0", "x", "c1"]);
  assert.deepEqual(join(2, 1), ["c0", "x", "c1"]);
  assert.deepEqual(join(1, 3), ["c0", "x", "c1"]);
  assert.deepEqual(join(3, 1), ["c0", "x", "c1"]);
});

test("moving a lone window sideways at the end of a ribbon does nothing", () => {
  const ws = build("a");
  m.move(ws, "a", "left");
  assert.deepEqual(shape(ws), [[["a"]]]);
});

test("moving up and down swaps cells, then changes ribbon, creating one if needed", () => {
  const ws = build("a", "b");
  m.drop(ws, "b", "a", "down");
  m.move(ws, "b", "up");
  assert.deepEqual(shape(ws), [[["b", "a"]]]);
  m.move(ws, "b", "up");
  assert.deepEqual(shape(ws), [[["b"]], [["a"]]]);
  m.move(ws, "b", "down");
  assert.deepEqual(shape(ws), [[["a"], ["b"]]]);
});

test("dropping on each side of a window", () => {
  const ws = build("a", "b");
  m.drop(ws, "b", "a", "left");
  assert.deepEqual(shape(ws), [[["b"], ["a"]]]);
  m.drop(ws, "b", "a", "right");
  assert.deepEqual(shape(ws), [[["a"], ["b"]]]);
  m.drop(ws, "b", "a", "up");
  assert.deepEqual(shape(ws), [[["b", "a"]]]);
  m.drop(ws, "b", "a", "down");
  assert.deepEqual(shape(ws), [[["a", "b"]]]);
});

test("dropping on the middle swaps windows and leaves weights in place", () => {
  const ws = build("a", "b", "c");
  m.drop(ws, "b", "a", "down");
  ws.ribbons[0].columns[0].cells[0].weight = 2;
  m.drop(ws, "a", "c", "middle");
  assert.deepEqual(shape(ws), [[["c", "b"], ["a"]]]);
  assert.deepEqual(weights(ws, 0, 0), [2, 1]);
});

test("resizing moves weight only from the neighbor", () => {
  const ws = build("a", "b", "c");
  m.drop(ws, "b", "a", "down");
  m.drop(ws, "c", "b", "down");
  m.resizePair(ws.ribbons[0].columns[0].cells, 1, 1, 0.5);
  assert.deepEqual(weights(ws, 0, 0), [1, 1.5, 0.5]);
});

test("growing a share adds pixels to one item and keeps the others' proportions", () => {
  const items = [{ weight: 1 }, { weight: 1 }, { weight: 2 }];
  m.growShare(items, 0, 200, 0, 1000);
  const [a, b, c] = items.map(i => i.weight), sum = a + b + c;
  assert.ok(Math.abs((a / sum) * 1000 - 450) < 1e-9);
  assert.ok(Math.abs(c / b - 2) < 1e-9);
});

test("growing a share stops at the minimum and at 90%", () => {
  const items = [{ weight: 1 }, { weight: 1 }];
  const share = () => items[0].weight / (items[0].weight + items[1].weight);
  m.growShare(items, 0, -1000, 100, 1000);
  assert.ok(Math.abs(share() - 0.1) < 1e-9);
  m.growShare(items, 0, 5000, 100, 1000);
  assert.ok(Math.abs(share() - 0.9) < 1e-9);
});

test("a single item has no share to grow", () => {
  const items = [{ weight: 1 }];
  m.growShare(items, 0, 200, 0, 1000);
  assert.deepEqual(items, [{ weight: 1 }]);
});

test("a new ribbon gets the mean ribbon weight", () => {
  const ws = build("a", "b");
  ws.ribbons[0].weight = 3;
  m.move(ws, "b", "down");
  assert.deepEqual(ws.ribbons.map(r => r.weight), [3, 3]);
});

test("a workspace shows one ribbon per row by default", () => {
  assert.equal(m.workspace().shown, 1);
});

test("a workspace keeps at least as many ribbons as each row shows", () => {
  const ws = m.workspace<string>(2);
  m.add(ws, "a", 100);
  assert.deepEqual(shape(ws), [[["a"]], []]);
  m.move(ws, "a", "down");
  assert.deepEqual(shape(ws), [[], [["a"]]]);
  m.show(ws, 3);
  assert.deepEqual(shape(ws), [[], [["a"]], []]);
  m.show(ws, 1);
  assert.deepEqual(shape(ws), [[["a"]]]);
});

test("focus up and down skips empty ribbons", () => {
  const ws = m.workspace<string>();
  m.show(ws, 3);
  m.add(ws, "a", 100);
  m.add(ws, "b", 100);
  m.setFocus(ws, "b");
  m.move(ws, "b", "down");
  m.setFocus(ws, "b");
  m.move(ws, "b", "down");
  assert.deepEqual(shape(ws), [[["a"]], [], [["b"]]]);
  assert.equal(m.neighbor(ws, "a", "down", anywhere), "b");
  assert.equal(m.neighbor(ws, "b", "up", anywhere), "a");
  m.show(ws, 2);
  assert.deepEqual(shape(ws), [[["a"]], [["b"]]]);
});

test("moveTo puts a window into another ribbon as a new column", () => {
  const ws = m.workspace<string>(2);
  m.add(ws, "a", 100);
  m.setFocus(ws, "a");
  m.add(ws, "b", 300);
  assert.deepEqual(shape(ws), [[["a"], ["b"]], []]);
  m.moveTo(ws, "b", 1);
  assert.deepEqual(shape(ws), [[["a"]], [["b"]]]);
  assert.equal(ws.ribbons[1].columns[0].width, 300);
});

test("a new window opens in the focused ribbon however wide it is", () => {
  const ws = m.workspace<string>(2);
  for (const w of ["a", "b", "c"]) {
    m.add(ws, w, 600);
    m.setFocus(ws, w);
  }
  assert.deepEqual(shape(ws), [[["a"], ["b"], ["c"]], []]);
  m.move(ws, "c", "down");
  m.setFocus(ws, "c");
  m.add(ws, "d", 600);
  assert.deepEqual(shape(ws), [[["a"], ["b"]], [["c"], ["d"]]]);
});

const widths = (ws: m.Workspace<string>) => ws.ribbons.map(r => r.columns.map(c => c.width));

test("a window that passes through other columns starts a new column at its own width", () => {
  const ws = m.workspace<string>();
  [300, 500, 700].forEach((width, i) => {
    m.add(ws, "abc"[i], width);
    m.setFocus(ws, "abc"[i]);
  });
  m.move(ws, "a", "right");
  m.move(ws, "a", "right");
  assert.deepEqual(shape(ws), [[["b"], ["a"], ["c"]]]);
  assert.deepEqual(widths(ws), [[500, 300, 700]]);
  m.move(ws, "a", "right");
  m.move(ws, "a", "right");
  assert.deepEqual(shape(ws), [[["b"], ["c"], ["a"]]]);
  assert.deepEqual(widths(ws), [[500, 700, 300]]);
  // Joining a column and leaving it for another ribbon or by a drop keeps it too.
  m.move(ws, "a", "left");
  m.move(ws, "a", "down");
  m.move(ws, "a", "down");
  assert.deepEqual(widths(ws), [[500, 700], [300]]);
  m.drop(ws, "a", "b", "down");
  m.drop(ws, "a", "c", "right");
  assert.deepEqual(widths(ws), [[500, 700, 300]]);
});

test("a window resized in a shared column keeps the new width when it leaves", () => {
  const ws = build("a", "b");
  m.move(ws, "b", "left");
  m.setWidth(m.find(ws, "b")!, 250);
  m.move(ws, "b", "right");
  assert.deepEqual(widths(ws), [[250, 250]]);
  m.move(ws, "b", "left");
  m.setWidth(m.find(ws, "a")!, 400);
  m.move(ws, "b", "right");
  assert.deepEqual(widths(ws), [[400, 250]]);
});

const cells = (ws: m.Workspace<string>) => ws.ribbons[0].columns.map(c => c.cells.map(cell => [cell.win, cell.weight]));

test("a new window joins the focused column when the heights asked for fit its room", () => {
  const ws = m.workspace<string>();
  m.add(ws, "a", 800, 400, () => ({ x: 0, room: 1000 }));
  m.setFocus(ws, "a");
  m.add(ws, "b", 800, 200, () => ({ x: 0, room: 1000 }));
  // Each share is in proportion to the height asked for.
  assert.deepEqual(cells(ws), [[["a", 1], ["b", 0.5]]]);
  // 400 + 200 + 500 is more than the column's 1000.
  m.add(ws, "c", 800, 500, () => ({ x: 0, room: 1000 }));
  assert.deepEqual(shape(ws), [[["a", "b"], ["c"]]]);
  // It goes right below the focused window and keeps the others' proportions.
  m.add(ws, "d", 800, 400, () => ({ x: 0, room: 1000 }));
  assert.deepEqual(cells(ws), [[["a", 1], ["d", 1], ["b", 0.5]], [["c", 1]]]);
});

test("a new window wider than the focused column starts its own column", () => {
  const ws = m.workspace<string>();
  m.add(ws, "a", 800, 400, () => ({ x: 0, room: 1000 }));
  m.add(ws, "b", 801, 200, () => ({ x: 0, room: 1000 }));
  assert.deepEqual(shape(ws), [[["a"], ["b"]]]);
  assert.deepEqual(widths(ws), [[800, 801]]);
});

test("a window that joined a column on opening leaves it at the width it asked for", () => {
  const ws = m.workspace<string>();
  m.add(ws, "a", 800, 400, () => ({ x: 0, room: 1000 }));
  m.add(ws, "b", 500, 200, () => ({ x: 0, room: 1000 }));
  assert.deepEqual(shape(ws), [[["a", "b"]]]);
  m.move(ws, "b", "right");
  assert.deepEqual(widths(ws), [[800, 500]]);
});

test("swapping two windows swaps the sizes they carry too", () => {
  const ws = m.workspace<string>();
  m.add(ws, "a", 800, 400, () => ({ x: 0, room: 1000 }));
  m.add(ws, "b", 500, 200, () => ({ x: 0, room: 1000 }));
  m.add(ws, "c", 900, 900, () => ({ x: 0, room: 1000 }));
  m.drop(ws, "b", "c", "middle");
  assert.deepEqual(cells(ws), [[["a", 1], ["c", 0.5]], [["b", 1]]]);
  m.move(ws, "c", "left");
  assert.deepEqual(widths(ws), [[900, 800, 900]]);
});

test("a new window joins the column closest to its width that can take it", () => {
  const ws = m.workspace<string>();
  const room = (c: m.Column<string>) => ({ x: 0, room: c.cells[0].win === "hidden" ? 0 : 1000 });
  for (const [w, width] of [["hidden", 610], ["wide", 1200], ["near", 700], ["nearer", 650], ["tall", 620]] as const) {
    m.add(ws, w, width, w === "tall" ? 900 : 300);
    m.setFocus(ws, w);
  }
  m.setFocus(ws, "wide");
  // "tall" has no height left and "hidden" is off screen, so 650 is the closest width.
  m.add(ws, "x", 600, 300, room);
  assert.deepEqual(shape(ws), [[["hidden"], ["wide"], ["near"], ["nearer", "x"], ["tall"]]]);
  // The focused column gets no preference over a closer width.
  m.setFocus(ws, "near");
  m.add(ws, "y", 600, 300, room);
  assert.deepEqual(shape(ws), [[["hidden"], ["wide"], ["near"], ["nearer", "y", "x"], ["tall"]]]);
  // Only the focused column is wide enough, so it takes the window.
  m.setFocus(ws, "wide");
  m.add(ws, "z", 1100, 300, room);
  assert.deepEqual(shape(ws)[0][1], ["wide", "z"]);
});

test("on a tie in width a new window joins the column whose x is nearest the focused one", () => {
  const ws = m.workspace<string>();
  for (const [w, width] of [["a", 700], ["b", 700], ["c", 500], ["d", 700]] as const) {
    m.add(ws, w, width, 300);
    m.setFocus(ws, w);
  }
  const x: Record<string, number> = { a: -400, b: 300, c: 1000, d: 1500 };
  const spot = (c: m.Column<string>) => ({ x: x[c.cells[0].win], room: 1000 });
  // c is too narrow. b and d are both one column away, and d's x is nearer.
  m.setFocus(ws, "c");
  m.add(ws, "x", 600, 300, spot);
  assert.deepEqual(shape(ws), [[["a"], ["b"], ["c"], ["d", "x"]]]);
  // The focused column is at no distance from itself.
  m.setFocus(ws, "b");
  m.add(ws, "y", 600, 300, spot);
  assert.deepEqual(shape(ws), [[["a"], ["b", "y"], ["c"], ["d", "x"]]]);
});

test("a window moving to another ribbon joins a column there by the same rule as a new one", () => {
  const ws = m.workspace<string>();
  for (const [w, width] of [["a", 700], ["b", 900], ["c", 700]] as const) {
    m.add(ws, w, width, 300);
    m.setFocus(ws, w);
  }
  const x: Record<string, number> = { a: 0, b: 700, c: 1600, x: 1500, y: 100, z: 0 };
  const spot = (c: m.Column<string>) => ({ x: x[c.cells[0].win], room: 1000 });
  m.move(ws, "c", "down");
  m.setFocus(ws, "c");
  for (const [w, width, height] of [["x", 600, 300], ["y", 600, 300], ["z", 600, 800]] as const) {
    m.add(ws, w, width, height);
    m.setFocus(ws, w);
  }
  assert.deepEqual(shape(ws), [[["a"], ["b"]], [["c"], ["x"], ["y"], ["z"]]]);
  // a is closer to 600 wide than b.
  m.move(ws, "x", "up", spot);
  assert.deepEqual(shape(ws), [[["a", "x"], ["b"]], [["c"], ["y"], ["z"]]]);
  assert.deepEqual(weights(ws, 0, 0), [1, 1]);
  m.move(ws, "y", "up", spot);
  assert.deepEqual(shape(ws), [[["a", "y", "x"], ["b"]], [["c"], ["z"]]]);
  // z asks for more height than any column has left, so it starts a column.
  m.move(ws, "z", "up", spot);
  assert.deepEqual(shape(ws), [[["a", "y", "x"], ["b"], ["z"]], [["c"]]]);
  assert.deepEqual(widths(ws), [[700, 900, 600], [700]]);
});

test("on a tie in width a window moving to another ribbon joins the column nearest the one it leaves", () => {
  const ws = m.workspace<string>();
  for (const w of ["a", "b", "c"]) {
    m.add(ws, w, 700, 300);
    m.setFocus(ws, w);
  }
  m.move(ws, "c", "down");
  const x: Record<string, number> = { a: 0, b: 700, c: 900 };
  m.move(ws, "c", "up", c => ({ x: x[c.cells[0].win], room: 1000 }));
  assert.deepEqual(shape(ws), [[["a"], ["b", "c"]]]);
});

test("a window leaving a shared column sideways enters the next column when that can take it", () => {
  const ws = m.workspace<string>();
  const spot = (c: m.Column<string>) => ({ x: 0, room: 1000 });
  m.add(ws, "a", 700, 300, spot);
  m.add(ws, "b", 600, 300, spot);
  for (const [w, width, height] of [["c", 800, 300], ["d", 500, 300], ["e", 900, 900]] as const) {
    m.add(ws, w, width, height);
    m.setFocus(ws, w);
  }
  assert.deepEqual(shape(ws), [[["a", "b"], ["c"], ["d"], ["e"]]]);
  // c is wide enough for b and has the height.
  m.move(ws, "b", "right", spot);
  assert.deepEqual(shape(ws), [[["a"], ["c", "b"], ["d"], ["e"]]]);
  assert.deepEqual(weights(ws, 0, 1), [1, 1]);
  // d is narrower than the 600 b asks for, so b starts a column before it.
  m.move(ws, "b", "right", spot);
  assert.deepEqual(shape(ws), [[["a"], ["c"], ["b"], ["d"], ["e"]]]);
  assert.deepEqual(widths(ws), [[700, 800, 600, 500, 900]]);
  // A lone b joins d as before. e has no height left for b, so b starts a column before it.
  m.move(ws, "b", "right", spot);
  m.move(ws, "b", "right", spot);
  assert.deepEqual(shape(ws), [[["a"], ["c"], ["d"], ["b"], ["e"]]]);
  // Going left works the same way.
  m.drop(ws, "b", "e", "down");
  m.move(ws, "b", "left", spot);
  assert.deepEqual(shape(ws), [[["a"], ["c"], ["d"], ["b"], ["e"]]]);
  m.drop(ws, "b", "d", "down");
  m.drop(ws, "d", "e", "up");
  m.move(ws, "d", "left", spot);
  assert.deepEqual(shape(ws), [[["a"], ["c"], ["b", "d"], ["e"]]]);
});
