export const SIDE = "side";

export const find = (node, id) => node.id === id ? node : (node.children ?? []).map(c => find(c, id)).find(Boolean);

const update = (node, id, fn) => node.id === id ? fn(node)
  : node.children ? { ...node, children: node.children.map(c => update(c, id, fn)) } : node;

const parentOf = (node, id) => (node.children ?? []).some(c => c.id === id) ? node
  : (node.children ?? []).map(c => parentOf(c, id)).find(Boolean);

const ids = node => [node.id, ...(node.children ?? []).flatMap(ids)];

const nextNumber = root => Math.max(0, ...ids(root).map(id => Number(/^(?:cell|split)-(\d+)/.exec(id ?? "")?.[1] ?? 0))) + 1;

const isCell = node => /^cell-\d+$/.test(node.id ?? "");

export const cells = node => isCell(node) ? [node] : (node.children ?? []).flatMap(cells);

export const terminalOf = cell => cell.children?.[1]?.content?.terminal ?? null;

const body = (id, terminal, was, near) => ({
  id: `${id}-body`, type: "block",
  content: terminal ? { terminal } : { mod: "side-view", props: { role: "pick", cell: id, was: was ?? null, near: near ?? null } },
});

const newCell = (id, terminal, near) => ({
  id, type: "column", resizable: false, min: 160, background: "background",
  corners: { radii: [11, 11, 11, 11], outside: "chrome" },
  children: [
    { id: `${id}-head`, type: "block", size: { px: 32 }, content: { mod: "side-view", props: { role: "head", cell: id } } },
    body(id, terminal, null, near),
  ],
});

export const newSide = terminal => ({
  id: SIDE, type: "row", background: "chrome", gap: 4, min: 240, children: [newCell("cell-1", terminal)],
});

export const show = (root, cell, terminal) => update(root, cell, c => ({ ...c, children: [c.children[0], body(cell, terminal)] }));

export const pick = (root, cell) => update(root, cell, c => ({ ...c, children: [c.children[0], body(cell, null, terminalOf(c))] }));

// herdr 會在程式結束時把它的區塊從版面拿掉，那一格就只剩標題。換回選單才有東西可選。
export const emptied = root => cells(find(root, SIDE) ?? {}).filter(c => !c.children?.[1]).map(c => c.id);

export const refill = root => emptied(root).reduce((r, cell) => show(r, cell, null), root);

export function split(root, cell, direction) {
  const type = direction === "down" ? "column" : "row";
  const n = nextNumber(root);
  const added = newCell(`cell-${n}`, null, terminalOf(find(root, cell)));
  const parent = parentOf(root, cell);
  if (parent.type === type) {
    return update(root, parent.id, p => ({ ...p, children: p.children.flatMap(c => c.id === cell ? [c, added] : [c]) }));
  }
  return update(root, cell, ({ size, ...c }) => ({
    id: `split-${n}`, type, background: "chrome", gap: 4, ...(size ? { size } : {}), children: [c, added],
  }));
}

export function remove(root, cell) {
  const parent = parentOf(root, cell);
  const rest = parent.children.filter(c => c.id !== cell);
  return update(root, parent.id, ({ size, ...p }) => parent.id !== SIDE && rest.length === 1
    ? { ...rest[0], ...(size ? { size } : {}) }
    : { ...p, ...(size ? { size } : {}), children: rest });
}

const setHidden = (node, hidden) => {
  const { hidden: _old, ...rest } = node;
  return hidden ? { ...rest, hidden: true } : rest;
};

export const zoomed = root => Boolean(find(root, "main")?.hidden);

export function zoom(root, cell) {
  const mark = node => isCell(node) ? setHidden(node, cell !== null && node.id !== cell)
    : setHidden({ ...node, children: node.children.map(mark) }, cell !== null && !cells(node).some(c => c.id === cell));
  return update(update(root, "main", m => setHidden(m, cell !== null)), SIDE, side => ({ ...mark(side), ...(side.hidden ? { hidden: true } : {}) }));
}

export const hide = root => update(zoom(root, null), SIDE, side => setHidden(side, true));

export const reveal = root => update(root, SIDE, side => setHidden(side, false));
