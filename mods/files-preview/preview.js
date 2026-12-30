// 一個檔案的預覽：圖片、PDF、排版後的 Markdown，其他是唯讀程式碼。Files 面板和放大視窗共用。
import { div, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { readTextFile, theme, settings } from "herdr";
import { loadPicture, isPicture, extension } from "./picture.js";
import { isOffice } from "./office.js";
import { drawPage, isPdf, loadPdf } from "./pdf.js";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const MARKDOWN = ["md", "markdown", "mdx"];
const TEXT_LIMIT = 400000;
const PAD = 12;
const PAGE_WIDTH = 1000;
// PDF 照顯示大小選一種寬度畫，放大後才不會糊。Herdr 關掉前不會釋放看過的圖片，所以不畫得更大。
const PAGE_PIXELS = [800, 1600, 2400];
const PICTURE_ZOOM = [0.25, 8];
const TEXT_ZOOM = [0.5, 3];

const between = (low, n, high) => Math.max(low, Math.min(n, high));

export class Preview {
  constructor() { this.raw = false; this.clear(); }

  clear() {
    this.code?.release();
    this.code = this.markdown = this.picture = this.pdf = this.error = this.request = null;
    this.actualSize = false;
    this.wholePage = this.converting = false;
    this.resetZoom();
  }

  resetZoom() { this.zoom = 1; this.scroll = { x: 0, y: 0 }; }

  /** `path`：絕對路徑；`on`：檔案在哪台機器，null 是這台。`ready`：已經存好的 { picture, pdf }，不用再抓一次。 */
  open(path, on, cx, ready = {}) {
    this.clear();
    if (ready.pdf) { this.pdf = { ...ready.pdf, pages: new Map([[`${ready.pdf.page}:${ready.picture.pixels}`, Promise.resolve(ready.picture)]]) }; this.picture = ready.picture; return; }
    if (ready.picture) { this.picture = ready.picture; return; }
    const request = this.request = {};
    cx.spawn(async cx => {
      try {
        if (isPicture(path)) {
          const loaded = await loadPicture(path, on);
          if (this.request === request) this.picture = loaded;
        } else if (isPdf(path) || isOffice(path)) {
          this.converting = isOffice(path);
          const id = await loadPdf(path, on);
          if (this.request !== request) return;
          this.pdf = { id, page: 1, count: 0, pages: new Map() };
          await this.showPage(1, cx);
        } else {
          const text = await readTextFile(path, { on });
          if (this.request === request) this.showText(path, text);
        }
      } catch (e) {
        if (this.request === request) this.error = isPicture(path) || isPdf(path) || isOffice(path) ? String(e?.message ?? e) : "無法預覽這個檔案（不是文字檔、太大，或讀不到）";
      } finally { cx.notify(); }
    });
  }

  page(pdf, n, pixels) {
    const key = `${n}:${pixels}`;
    if (!pdf.pages.has(key)) {
      const drawn = drawPage(pdf.id, n, pixels).then(picture => ({ ...picture, page: n, pixels }));
      pdf.pages.set(key, drawn);
      drawn.catch(() => pdf.pages.delete(key));
    }
    return pdf.pages.get(key);
  }

  pagePixels() {
    const { base, width } = this.fit(), needed = base * width * this.zoom * (settings()?.zoom || 1);
    return PAGE_PIXELS.find(pixels => pixels >= needed) ?? PAGE_PIXELS.at(-1);
  }

  async showPage(n, cx) {
    const pdf = this.pdf;
    pdf.page = n;
    const here = () => this.pdf === pdf && pdf.page === n;
    let pixels;
    do {
      pixels = this.pagePixels();
      try {
        const picture = await this.page(pdf, n, pixels);
        if (!here()) return;
        if (this.picture?.page !== n) this.scroll = { x: 0, y: 0 };
        this.picture = picture;
        this.error = null;
        pdf.count = picture.count;
      } catch (e) {
        // 只是重畫得更清楚時失敗，就留著原本那張。
        if (!here() || this.picture?.page === n) return;
        this.picture = null;
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    } while (this.picture && pixels < this.pagePixels());
    // 先畫好下一頁，往後翻才不用等。
    if (n < pdf.count) this.page(pdf, n + 1, pixels).catch(() => {});
  }

  turn(by, cx) {
    const n = (this.pdf?.page ?? 0) + by;
    if (!this.pdf || n < 1 || n > this.pdf.count) return;
    cx.spawn(cx => this.showPage(n, cx));
    cx.notify();
  }

  sharpen(cx) {
    if (this.pdf && this.picture && this.picture.pixels !== this.pagePixels()) cx.spawn(cx => this.showPage(this.pdf.page, cx));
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
      .when(this.zoom !== 1, el => el.child(button("preview-zoom", `${Math.round(this.zoom * 100)}% ✕`, cx => { this.resetZoom(); this.sharpen(cx); }).tooltip("回到原本大小")))
      .when(Boolean(pdf?.count), el => el
        .child(button("preview-back", "‹", cx => this.turn(-1, cx)))
        .child(div().text_size(11.5).text_color(t.dim).child(`${pdf?.page} / ${pdf?.count}`))
        .child(button("preview-next", "›", cx => this.turn(1, cx)))
        .child(button("preview-whole", this.wholePage ? "符合寬度" : "整頁", cx => { this.wholePage = !this.wholePage; this.resetZoom(); this.sharpen(cx); })))
      .when(Boolean(p) && !pdf, el => el.child(div().px(4).text_size(11.5).text_color(t.dim).child(`${p?.width} × ${p?.height}`)))
      .when(Boolean(p) && !pdf && !expand, el => el.child(button("preview-size", this.actualSize ? "符合視窗" : "原始大小", () => { this.actualSize = !this.actualSize; this.resetZoom(); })))
      .when(this.markdown !== null, el => el.child(button("preview-raw", this.raw ? "預覽" : "原始碼", () => { this.raw = !this.raw; })))
      .when(Boolean(expand) && Boolean(p || this.code), el => el.child(button("preview-expand", "放大", expand)));
  }

  body(expand) {
    const t = theme();
    if (this.picture) return this.pictureBody(t, expand);
    if (this.markdown !== null && !this.raw) {
      return this.zoomable(div().id("preview-markdown").size_full().overflow_y_scrollbar().px(16).py(12).text_size((expand ? 13 : 14) * this.zoom)
        .child(TextView.markdown("preview-markdown-text", this.markdown).selectable()));
    }
    if (this.code) {
      const font = settings();
      return this.zoomable(Editor.new(this.code).font_family(font.font_family).text_size(font.font_size * this.zoom).size_full());
    }
    return div().p(12).text_color(t.dim).child(this.error || (this.converting ? "轉換中，第一次會比較久…" : "讀取中…"));
  }

  zoomBy(e, limits) {
    // 滑鼠滾輪一格固定縮放 10%，觸控板照移動距離。
    const factor = e.delta_lines?.y ? 1.1 ** Math.sign(e.delta_lines.y) : Math.exp(e.delta.y * 0.002);
    const zoom = between(limits[0], this.zoom * factor, limits[1]);
    // 經過 100% 時停在剛好 100%。
    return (this.zoom - 1) * (zoom - 1) < 0 || Math.abs(zoom - 1) < 0.001 ? 1 : zoom;
  }

  // 蓋一層透明的在上面先收到滾輪，Ctrl＋滾輪才不會同時捲動下面的內容。點擊和選字照樣會穿過去。
  zoomable(content) {
    return div().relative().flex_1().min_h(0).w_full().child(content)
      .child(div().absolute().inset_0().on_scroll_wheel((e, cx) => {
        if (!e.modifiers.control) return;
        cx.stop_propagation();
        this.zoom = this.zoomBy(e, TEXT_ZOOM);
        cx.notify();
      }));
  }

  /** 沒縮放時的大小：width × height 是內容，乘上 base 是畫出來的大小。 */
  fit() {
    const { area, picture } = this;
    if (!picture || !area) return { base: 0, width: 0, height: 0 };
    const { width, height } = this.pdf ? { width: PAGE_WIDTH, height: PAGE_WIDTH * picture.height / picture.width } : picture;
    const across = Math.min(1, (area.width - 2 * PAD) / width);
    const base = this.pdf && !this.wholePage ? across : this.actualSize ? 1 : Math.min(across, (area.height - 2 * PAD) / height);
    return { base: Math.max(0, base), width, height };
  }

  /** 圖片現在的大小和左上角位置；放得下就置中，放不下就照捲動位置，捲過頭會拉回來。 */
  place() {
    const { base, width, height } = this.fit(), w = width * base * this.zoom, h = height * base * this.zoom;
    const along = (size, room, scroll) => {
      const most = size + 2 * PAD - room;
      return most <= 0 ? [(room - size) / 2, 0] : [PAD - between(0, scroll, most), between(0, scroll, most)];
    };
    const [left, x] = along(w, this.area?.width ?? 0, this.scroll.x), [top, y] = along(h, this.area?.height ?? 0, this.scroll.y);
    return { w, h, left, top, scroll: { x, y } };
  }

  wheel(e, cx) {
    cx.stop_propagation();
    if (!this.area) return;
    if (!e.modifiers.control) {
      const sideways = e.modifiers.shift && !e.delta.x;
      const { x, y } = this.place().scroll;
      this.scroll = { x: x - (sideways ? e.delta.y : e.delta.x), y: y - (sideways ? 0 : e.delta.y) };
    } else {
      // 游標指著的地方縮放後留在原位。位置是沒算進 Herdr 縮放比例的大小。
      const ratio = settings()?.zoom || 1, before = this.place(), old = this.zoom;
      const at = e.local_position ? { x: e.local_position.x / ratio, y: e.local_position.y / ratio } : { x: this.area.width / 2, y: this.area.height / 2 };
      this.zoom = this.zoomBy(e, PICTURE_ZOOM);
      const grown = this.zoom / old;
      this.scroll = { x: PAD - at.x + (at.x - before.left) * grown, y: PAD - at.y + (at.y - before.top) * grown };
      this.sharpen(cx);
    }
    this.scroll = this.place().scroll;
    cx.notify();
  }

  pictureBody(t, expand) {
    const { w, h, left, top } = this.place();
    // on_size_change 回報的是沒算進 Herdr 縮放比例的大小，畫的時候要換算回來。
    return div().id("preview-area").relative().flex_1().min_h(0).w_full().overflow_hidden()
      .on_size_change((size, cx) => {
        const zoom = settings()?.zoom || 1;
        this.area = { width: size.width / zoom, height: size.height / zoom };
        this.sharpen(cx);
        cx.notify();
      })
      .on_scroll_wheel((e, cx) => this.wheel(e, cx))
      .when(Boolean(expand), el => el.cursor_pointer().on_click((_e, cx) => expand(cx)))
      .when(w > 0, el => el.child(image(this.picture.path).absolute().left(left).top(top).w(Math.max(1, w)).h(Math.max(1, h))));
  }
}
