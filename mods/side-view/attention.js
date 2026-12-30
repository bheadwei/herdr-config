// 有 agent 停下來等回覆，而且不在畫面上時，把左邊切到它。
import { v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { agents, appHome, closeOverlay, exec, focused, layout, openOverlay, panes, props, run, spaces, theme, window } from "herdr";
import { SIDE, cells, find, terminalOf, zoomed } from "./tree.js";

const shownCells = node => node.hidden ? [] : /^cell-/.test(node.id ?? "") ? cells(node) : (node.children ?? []).flatMap(shownCells);

export const onRight = root => shownCells(find(root, SIDE) ?? {}).map(terminalOf).filter(Boolean);

export function onLeft(root) {
  if (find(root, "main")?.hidden) return [];
  const tab = spaces().find(s => s.active)?.tabs.find(x => x.active)?.id;
  const inTab = panes().filter(p => p.tab === tab && p.terminal);
  const big = inTab.filter(p => p.zoomed);
  return (big.length ? big : inTab).map(p => p.terminal);
}

// 5 分鐘內沒等到就回 false，由下一次檢查重新等。
async function handsOff() {
  if (window()?.platform !== "windows") return true;
  try {
    const { code } = await exec("powershell",
      ["-NoProfile", "-WindowStyle", "Hidden", "-File", `${appHome()}/mods/side-view/wait-idle.ps1`], { timeout: 330000 });
    return code !== 2;
  } catch {
    return true;
  }
}

export class Attention {
  constructor(unzoom) {
    this.unzoom = unzoom;
    // 每次停下來只切一次，之後要不要留在那裡由人決定。
    this.met = new Set();
    this.known = new Set();
  }

  next() {
    const root = layout(), left = onLeft(root), right = onRight(root);
    for (const a of agents()) {
      if (a.status !== "blocked") this.met.delete(a.address);
      // 一出現就在等的，是 herdr 剛開啟或剛連上那台機器，不是新的事。
      else if (!this.known.has(a.address) || left.includes(a.address) || right.includes(a.address)) this.met.add(a.address);
      this.known.add(a.address);
    }
    const waiting = agents().filter(a => a.status === "blocked");
    const busyWith = zoomed(root) ? right : [...left, right.find(x => x === focused()?.terminal)];
    if (waiting.some(a => busyWith.includes(a.address))) return null;
    return waiting.filter(a => !this.met.has(a.address)).sort((a, b) => (a.since ?? 0) - (b.since ?? 0))[0] ?? null;
  }

  check(cx) {
    const agent = this.next();
    if (!agent) return;
    if (!window()?.active) return this.go(agent, cx);
    if (this.waiting) return;
    this.waiting = true;
    cx.spawn(async cx => {
      const quiet = await handsOff();
      this.waiting = false;
      const still = quiet && this.next();
      if (still) this.go(still, cx);
    });
  }

  go(agent, cx) {
    this.met.add(agent.address);
    // 先接走鍵盤再切，沒打完的字和 Enter 才不會變成對那個 agent 的回答。
    if (window()?.active) {
      openOverlay({ mod: "side-view", kind: "popup", at: "top", offset: 56, width: 380, height: 66,
        props: { role: "arrived", name: agent.space_name || agent.program?.name || "agent" } });
    }
    if (zoomed(layout())) this.unzoom(cx);
    run("agent.focus", { terminal: agent.address });
  }
}

export function arrived(handle) {
  const t = theme(), { name, overlay } = props();
  return v_flex().id("side-arrived").track_focus(handle).size_full().px(16).justify_center().gap(3).bg(t.popover)
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "escape") closeOverlay(overlay);
      cx.stop_propagation();
    })
    .on_click(() => closeOverlay(overlay))
    .child(div().truncate().text_size(13).font_semibold().text_color(t.foreground).child(`已切到 ${name}，它在等你回覆`))
    .child(div().text_size(12).text_color(t.muted).child("按 Enter 或點一下畫面，就可以開始打字"));
}
