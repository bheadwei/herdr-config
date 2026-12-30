// 一個檔案的預覽：圖片、PDF、排版後的 Markdown，其他是唯讀程式碼。Files 面板和放大視窗共用。
import { div, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { readTextFile, theme, settings } from "herdr";
import { loadPicture, isPicture, extension } from "./picture.js";
import { drawPage, isPdf, loadPdf } from "./pdf.js";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const MARKDOWN = ["md", "markdown", "mdx"];
const TEXT_LIMIT = 400000;
const PAD = 12;
const PAGE_WIDTH = 1000;

export class Preview {
  constructor() { this.raw = false; this.clear(); }

  clear() {
    this.code?.release();
    this.code = this.markdown = this.picture = this.pdf = this.error = this.request = null;
    this.actualSize = false;
    this.wholePage = false;
  }

  /** `path`：絕對路徑；`on`：檔案在哪台機器，null 是這台。`ready`：已經存好的 { picture, pdf }，不用再抓一次。 */
  open(path, on, cx, ready = {}) {
    this.clear();
    if (ready.pdf) { this.pdf = { ...ready.pdf, pages: new Map([[ready.pdf.page, Promise.resolve(ready.picture)]]) }; this.picture = ready.picture; return; }
    if (ready.picture) { this.picture = ready.picture; return; }
    const request = this.request = {};
    cx.spawn(async cx => {
      try {
        if (isPicture(path)) {
          const loaded = await loadPicture(path, on);
          if (this.request === request) this.picture = loaded;
        } else if (isPdf(path)) {
          const id = await loadPdf(path, on);
          if (this.request !== request) return;
          this.pdf = { id, page: 1, count: 0, pages: new Map() };
          await this.showPage(1);
        } else {
          const text = await readTextFile(path, { on });
          if (this.request === request) this.showText(path, text);
        }
      } catch (e) {
        if (this.request === request) this.error = isPicture(path) || isPdf(path) ? String(e?.message ?? e) : "無法預覽這個檔案（不是文字檔、太大，或讀不到）";
      } finally { cx.notify(); }
    });
  }

  page(pdf, n) {
    if (!pdf.pages.has(n)) {
      const drawn = drawPage(pdf.id, n);
      pdf.pages.set(n, drawn);
      drawn.catch(() => pdf.pages.delete(n));
    }
    return pdf.pages.get(n);
  }

  async showPage(n) {
    const pdf = this.pdf;
    pdf.page = n;
    const here = () => this.pdf === pdf && pdf.page === n;
    try {
      const picture = await this.page(pdf, n);
      if (!here()) return;
      this.picture = picture;
      this.error = null;
      pdf.count = picture.count;
    } catch (e) {
      if (!here()) return;
      this.picture = null;
      this.error = String(e?.message ?? e);
    }
    // 先畫好下一頁，往後翻才不用等。
    if (n < pdf.count) this.page(pdf, n + 1).catch(() => {});
  }

  turn(by, cx) {
    const n = (this.pdf?.page ?? 0) + by;
    if (!this.pdf || n < 1 || n > this.pdf.count) return;
    cx.spawn(async cx => { await this.showPage(n); cx.notify(); });
    cx.notify();
  }

  showText(path, text) {
    if (text === null) { this.error = "這個檔案已經不在了"; return; }
    if (text.includes("\0")) { this.error = "這不是文字檔，無法預覽"; return; }
    const t = theme(), ext = extension(path);
    const value = text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) + "\n… (檔案太長，後面省略)" : text;
    this.markdown = MARKDOWN.includes(ext) ? value : null;
    this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true, value,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
  }

  toolbar(expand) {
    const t = theme();
    const button = (id, label, act) => div().id(id).flex_none().px(6).h(22).flex().items_center().rounded(5).text_size(12).text_color(t.muted)
      .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { act(cx); cx.notify(); }).child(label);
    const p = this.picture, pdf = this.pdf;
    return h_flex().flex_none().gap(2).items_center()
      .when(Boolean(pdf?.count), el => el
        .child(button("preview-back", "‹", cx => this.turn(-1, cx)))
        .child(div().text_size(11.5).text_color(t.dim).child(`${pdf?.page} / ${pdf?.count}`))
        .child(button("preview-next", "›", cx => this.turn(1, cx)))
        .child(button("preview-whole", this.wholePage ? "符合寬度" : "整頁", () => { this.wholePage = !this.wholePage; })))
      .when(Boolean(p) && !pdf, el => el.child(div().px(4).text_size(11.5).text_color(t.dim).child(`${p?.width} × ${p?.height}`)))
      .when(Boolean(p) && !pdf && !expand, el => el.child(button("preview-size", this.actualSize ? "符合視窗" : "原始大小", () => { this.actualSize = !this.actualSize; })))
      .when(this.markdown !== null, el => el.child(button("preview-raw", this.raw ? "預覽" : "原始碼", () => { this.raw = !this.raw; })))
      .when(Boolean(expand) && Boolean(p || this.code), el => el.child(button("preview-expand", "放大", expand)));
  }

  body(expand) {
    const t = theme();
    if (this.picture) return this.pictureBody(t, expand);
    if (this.markdown !== null && !this.raw) {
      return div().id("preview-markdown").flex_1().min_h(0).overflow_y_scrollbar().px(16).py(12)
        .child(TextView.markdown("preview-markdown-text", this.markdown).selectable());
    }
    if (this.code) {
      const font = settings();
      return Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
    }
    return div().p(12).text_color(t.dim).child(this.error || "讀取中…");
  }

  pictureBody(t, expand) {
    const { path, width, height } = this.picture, area = this.area;
    const wide = this.pdf && !this.wholePage;
    const scale = wide ? area ? Math.min(area.width - 2 * PAD, PAGE_WIDTH) / width : 0
      : this.actualSize ? 1 : area ? Math.min(1, (area.width - 2 * PAD) / width, (area.height - 2 * PAD) / height) : 0;
    const picture = image(path).flex_none().w(Math.max(1, width * scale)).h(Math.max(1, height * scale));
    // on_size_change 回報的是沒算進 Herdr 縮放比例的大小，畫的時候要換算回來。
    return div().id("preview-area").flex_1().min_h(0).w_full().overflow_hidden()
      .on_size_change((size, cx) => {
        const zoom = settings()?.zoom || 1;
        this.area = { width: size.width / zoom, height: size.height / zoom };
        cx.notify();
      })
      .child(wide ? v_flex().id(`preview-page-${this.pdf.page}`).size_full().overflow_y_scroll().items_center().py(PAD)
        .when(Boolean(expand), el => el.cursor_pointer().on_click((_e, cx) => expand(cx)))
        .when(scale > 0, el => el.child(picture))
        : this.actualSize
        ? div().id("preview-scroll").size_full().overflow_scroll().child(picture)
        : v_flex().id("preview-fit").size_full().items_center().justify_center()
          .when(Boolean(expand), el => el.cursor_pointer().on_click((_e, cx) => expand(cx)))
          .when(scale > 0, el => el.child(picture)));
  }
}
