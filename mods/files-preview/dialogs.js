// 右鍵選單、輸入新名稱的視窗，以及刪除前的確認。都是這個 mod 另外開的 overlay，用 shared 把結果交回面板。
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, theme, closeOverlay, openOverlay, setShared } from "herdr";
import { absolute, create, isWindows, nameProblem } from "./actions.js";

export const REQUEST = "files-preview.request";
const ROW = 31, LINE = 9, PAD = 5;

const reply = (target, action, extra) => setShared(REQUEST, { id: `${Date.now()}-${Math.random()}`, from: target.from, key: target.key, action, ...extra });
const parent = path => path.split("/").slice(0, -1).join("/");
const base = path => path.split(/[\\/]/).pop();

// [動作, 文字]；null 是分隔線。target：{ from, key, root, on, path, dir }，path 是相對路徑，"" 是整個面板的資料夾。
const items = target => [
  ["path", "複製路徑"],
  ...(target.path ? [["relative", "複製相對路徑"], ["name", "複製名稱"]] : []),
  null,
  ["file", "新增檔案…"],
  ["folder", "新增資料夾…"],
  ...(isWindows(null) ? [["paste", "貼上檔案總管複製的檔案"]] : []),
  ...(target.path ? [null, ["delete", "刪除…"]] : []),
];

export function openMenu(target) {
  const height = items(target).reduce((n, item) => n + (item ? ROW : LINE), 2 * PAD);
  openOverlay({ mod: "files-preview", kind: "popup", width: 230, height, props: { menu: target } });
}

const button = (id, label, colors, act) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
  .border_color(colors.border).bg(colors.background).text_color(colors.text)
  .text_size(12.5).cursor_pointer().hover(s => s.opacity(0.88)).on_click(act).child(label);
const plain = t => ({ border: t.input, background: t.raised, text: t.foreground });
const place = target => `${target.on ? `${target.on}：` : ""}`;

export class Menu {
  constructor(cx) {
    this.at = -1;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(action, cx) {
    const { menu: target, overlay } = props();
    const folder = target.dir ? target.path : parent(target.path);
    const text = { path: absolute(target.root, target.path, target.on), relative: target.path, name: base(target.path) }[action];
    if (text !== undefined) { cx.write_to_clipboard(text); reply(target, "copied", { text }); }
    else if (action === "paste") reply(target, "paste", { folder });
    closeOverlay(overlay);
    if (action === "delete") openOverlay({ mod: "files-preview", kind: "dialog", width: 440, height: 190, props: { remove: target } });
    if (action === "file" || action === "folder") {
      openOverlay({ mod: "files-preview", kind: "dialog", width: 420, height: 206, props: { create: { ...target, folder, kind: action } } });
    }
  }

  render(t) {
    const list = items(props().menu), choices = list.filter(Boolean);
    return v_flex().id("files-menu").track_focus(this.handle).size_full().p(PAD).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % choices.length;
        else if (e.key === "up") this.at = (Math.max(this.at, 0) + choices.length - 1) % choices.length;
        else if (e.key === "enter" && choices[this.at]) this.choose(choices[this.at][0], cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(list.map(item => item
        ? h_flex().id(`files-menu-${item[0]}`).h(ROW).flex_none().px(9).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
          .when(item === choices[this.at], el => el.bg(t.selected))
          .when(item[0] === "delete", el => el.text_color(t.ansi1))
          .on_click((_e, cx) => this.choose(item[0], cx)).child(item[1])
        : div().mx(7).my(4).h(1).flex_none().bg(t.border)));
  }
}

export class NameDialog {
  constructor(cx) {
    this.input = InputState.new({ value: "" });
    this.input.on("change", (_e, cx) => { this.error = null; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
    this.handle = cx.focus_handle();
  }

  submit(cx) {
    if (this.busy) return;
    const { create: target, overlay } = props(), { root, on, folder, kind } = target;
    const name = this.input.value().trim();
    this.error = nameProblem(name, on);
    if (!this.error) {
      this.busy = true;
      const path = folder ? `${folder}/${name}` : name;
      cx.spawn(async cx => {
        try {
          await create(absolute(root, path, on), kind === "folder", on);
          reply(target, "created", { folder });
          closeOverlay(overlay);
        } catch (e) { this.error = String(e?.message ?? e); }
        finally { this.busy = false; cx.notify(); }
      });
    }
    cx.notify();
  }

  render(t) {
    const { create: target, overlay } = props();
    return v_flex().id("files-name").track_focus(this.handle).size_full().p(18).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(div().text_size(15).font_semibold().child(target.kind === "folder" ? "新增資料夾" : "新增檔案"))
      .child(div().pt(4).pb(12).text_size(11.5).text_color(t.dim).truncate().child(place(target) + absolute(target.root, target.folder, target.on)))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(this.error ? t.ansi1 : t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().h(20).pt(4).text_size(11.5).text_color(t.ansi1).truncate().child(this.error ?? ""))
      .child(h_flex().pt(8).gap(8).justify_end()
        .child(button("files-name-cancel", "取消", plain(t), () => closeOverlay(overlay)))
        .child(button("files-name-ok", this.busy ? "新增中…" : "新增", { border: t.solid, background: t.solid, text: t.solid_foreground }, (_e, cx) => this.submit(cx))));
  }
}

// Enter 不會確認，避免在選單按 Enter 時連按兩下就刪掉。
export class DeleteDialog {
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  render(t) {
    const { remove: target, overlay } = props(), { root, path, on, dir } = target;
    const warning = isWindows(on) ? "會移到資源回收筒。" : "會直接刪除，沒辦法復原。";
    const confirm = () => { reply(target, "delete", { root, path, on, dir }); closeOverlay(overlay); };
    return v_flex().id("files-delete").track_focus(this.handle).size_full().p(18).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(div().text_size(15).font_semibold().truncate().child(`刪除${dir ? "資料夾" : "檔案"}「${base(path)}」？`))
      .child(div().pt(6).text_size(11.5).text_color(t.dim).truncate().child(place(target) + absolute(root, path, on)))
      .child(div().pt(12).text_size(12.8).child(`${dir ? "資料夾和裡面所有內容" : "這個檔案"}${warning}`))
      .child(h_flex().flex_1().items_end().gap(8).justify_end()
        .child(button("files-delete-cancel", "取消", plain(t), () => closeOverlay(overlay)))
        .child(button("files-delete-ok", "刪除", { border: t.ansi1, background: t.ansi1, text: t.background }, confirm)));
  }
}
