import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, focused, layout, nextCommand, notify, panes, props, readTextFile, run, shared, spaces, theme, writeTextFile } from "herdr";
import { SIDE, cells, emptied, find, hide, pick, refill, remove, reveal, show, split, terminalOf, zoom, zoomed } from "./tree.js";
import { Attention, arrived } from "./attention.js";

// Not layout.set: arguments to run() may nest 16 levels at most, and a split goes deeper.
function save(root, cx) {
  cx.spawn(async () => {
    try {
      const file = `${appHome()}/layouts/${shared("layout")}.json`;
      await writeTextFile(file, JSON.stringify(root, null, 2) + "\n", await readTextFile(file));
    } catch (e) {
      notify({ title: "版面沒有存成功", body: String(e), level: "error" });
    }
  });
}

const label = p => {
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
  return p.name || title || p.program?.name || "terminal";
};

const spaceOf = pane => spaces().find(s => s.tabs.some(tab => tab.id === pane.tab));
const machineName = space => space?.machine ?? "這台電腦";

function toggle(cx) {
  const root = layout();
  const side = find(root, SIDE);
  if (side) save(side.hidden ? reveal(root) : hide(root), cx);
}

function close(cell, cx) {
  const root = layout();
  save(cells(find(root, SIDE)).length > 1 ? remove(zoom(root, null), cell) : hide(root), cx);
}

function programIcon(p, color) {
  if (!p?.icon) return svg("mods/workspace-chrome/terminal.svg").size(14).flex_none().text_color(color);
  return p.tint ? svg(p.icon).size(14).flex_none().text_color(color) : image(p.icon).size(14).flex_none();
}

function statusMark(t, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
  return div().size(7).flex_none().rounded(4).bg(t[status] ?? t.dim);
}

export default class SideView extends View {
  init(_props, cx) {
    this.pending = null;
    if (props()?.role === "arrived") {
      this.handle = cx.focus_handle();
      this.handle.focus();
    }
    if (checking() || props()?.role !== "rail") return;
    const attention = new Attention(cx => save(zoom(layout(), null), cx));
    cx.timer.every(1000, cx => {
      this.refill(cx);
      attention.check(cx);
    });
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        // After a hot reload this throws, so the old build stops taking commands.
        cx.notify();
        if (command === "toggle") toggle(cx);
      }
    });
  }

  // 每次清空只補一次，存檔失敗時才不會每秒跳一次錯誤。
  refill(cx) {
    const gone = emptied(layout()).join();
    if (gone && gone !== this.refilled) save(refill(layout()), cx);
    this.refilled = gone;
  }

  button(t, id, icon, tip, action) {
    return div().id(id).p(4).flex_none().rounded(4).text_color(t.muted)
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(tip).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(svg(icon).size(14));
  }

  rail(t) {
    const open = !find(layout(), SIDE)?.hidden;
    return v_flex().size_full().bg(t.chrome).items_center().pt(6)
      .child(this.button(t, "side-toggle", "mods/workspace-chrome/panel-right.svg", open ? "隱藏右邊畫面" : "顯示右邊畫面", toggle));
  }

  head(t, cell) {
    const root = layout();
    const node = find(root, cell);
    if (!node) return div();
    const terminal = terminalOf(node);
    const p = terminal && panes().find(x => x.terminal === terminal);
    const on = Boolean(terminal) && focused()?.terminal === terminal;
    const big = zoomed(root);
    const name = p ? label(p) : terminal ? `${terminal}（已關閉或未連線）` : "選擇要顯示的 agent";
    return h_flex().id(`side-head-${cell}`).size_full().px(10).gap(4).items_center().bg(t.background).text_size(12.5)
      .child(h_flex().id(`side-name-${cell}`).flex_1().min_w(0).h(24).px(4).gap(8).items_center().rounded(5)
        .when(Boolean(terminal), el => el.hover(s => s.bg(t.hover)).tooltip("換成別的 agent").on_click((_e, cx) => save(pick(layout(), cell), cx)))
        .child(programIcon(p?.program, on ? t.foreground : t.dim))
        .child(div().min_w(0).truncate().font_medium().text_color(on ? t.foreground : t.muted).child(name))
        .when(Boolean(p), el => el.child(div().min_w(0).truncate().text_color(t.dim).child(machineName(spaceOf(p)))))
        .when(Boolean(terminal), el => el.child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim)))
        .when(Boolean(p?.status), el => el.child(statusMark(t, p.status))))
      .when(!big, el => el
        .child(this.button(t, `side-r-${cell}`, "mods/pane/split-right.svg", "往右分割", cx => save(split(layout(), cell, "right"), cx)))
        .child(this.button(t, `side-d-${cell}`, "mods/pane/split-down.svg", "往下分割", cx => save(split(layout(), cell, "down"), cx))))
      .child(this.button(t, `side-z-${cell}`, `mods/pane/${big ? "unzoom" : "zoom"}.svg`, big ? "還原" : "放大這格", cx => save(zoom(layout(), big ? null : cell), cx)))
      .child(this.button(t, `side-x-${cell}`, "mods/pane/close.svg", "關閉這格（agent 會繼續執行）", cx => close(cell, cx)));
  }

  // tab.new returns nothing to mods, so the new terminal is the one that wasn't there before.
  adopt(cell, cx) {
    if (!this.pending) return;
    const made = panes().find(p => p.terminal && !this.pending.before.has(p.terminal) && spaceOf(p)?.id === this.pending.space);
    if (!made) return;
    this.pending = null;
    save(show(layout(), cell, made.terminal), cx);
  }

  open(space, near, cx) {
    const live = panes();
    const from = live.find(p => p.terminal === near && spaceOf(p)?.id === space.id) ?? live.find(p => p.cwd && spaceOf(p)?.id === space.id);
    this.pending = { space: space.id, before: new Set(live.map(p => p.terminal)) };
    run("tab.new", { space: space.id, focus: false, ...(from?.cwd ? { folder: from.cwd } : {}) });
    cx.notify();
  }

  row(t, id, icon, name, hint, mark, action) {
    return h_flex().id(id).h(34).px(10).gap(10).items_center().flex_none().rounded(7)
      .text_color(action ? t.foreground : t.dim)
      .when(Boolean(action), el => el.hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx)))
      .child(icon)
      .child(div().min_w(0).truncate().child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(hint))
      .when(Boolean(mark), el => el.child(mark));
  }

  pick(t, { cell, was, near }, cx) {
    this.adopt(cell, cx);
    const shown = new Set(cells(find(layout(), SIDE) ?? {}).map(terminalOf));
    const tab = focused()?.tab;
    const heading = text => div().px(10).pt(12).pb(4).text_size(11.5).text_color(t.dim).child(text);
    const list = v_flex().id(`side-pick-${cell}`).size_full().bg(t.background).p(10).text_size(13).overflow_y_scroll();
    if (this.pending) return list.child(heading("正在開啟新的終端機…"));
    return list
      .when(Boolean(was), el => el.child(this.row(t, `back-${cell}`, svg("mods/workspace-chrome/chevron-left.svg").size(14).flex_none(), "返回原本的 agent", "", null,
        cx => save(show(layout(), cell, was), cx))))
      .child(heading("顯示執行中的 agent"))
      .children(panes().filter(p => p.terminal && p.terminal !== was).map(p => {
        const space = spaceOf(p), used = shown.has(p.terminal);
        const where = `${space?.name ?? ""} · ${machineName(space)}`;
        return this.row(t, `pick-${cell}-${p.terminal}`, programIcon(p.program, t.muted), label(p),
          used ? `${where} · 已在右邊` : p.tab === tab ? `${where} · 左邊正在顯示` : where,
          p.status ? statusMark(t, p.status) : null,
          used ? null : cx => save(show(layout(), cell, p.terminal), cx));
      }))
      .child(heading("開新的終端機"))
      .children(spaces().map(s => this.row(t, `new-${cell}-${s.id}`, svg("mods/workspace-chrome/plus.svg").size(14).flex_none().text_color(t.muted),
        s.name || "未命名", machineName(s), null, cx => this.open(s, near ?? was, cx))));
  }

  render(cx) {
    const t = theme(), p = props() ?? {};
    if (p.role === "rail") return this.rail(t);
    if (p.role === "head") return this.head(t, p.cell);
    if (p.role === "pick") return this.pick(t, p, cx);
    if (p.role === "arrived") return arrived(this.handle);
    return div();
  }
}
