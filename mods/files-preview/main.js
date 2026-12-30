// Based on Herdr's own Files panel (Apache-2.0). Changed: pictures, PDFs and rendered Markdown, also from other machines, a larger view, and a menu to copy paths, create, upload and delete files.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, watchFolder, theme, settings, window, props, openOverlay, closeOverlay, shared, setShared, notify } from "herdr";
import { Preview } from "./preview.js";
import { absolute, copiedFiles, isTemporary, remove, under, upload } from "./actions.js";
import { DeleteDialog, Menu, NameDialog, REQUEST, openMenu } from "./dialogs.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const PER_FOLDER = 500, TOTAL = 5000;

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    if (props()?.menu) { this.overlay = new Menu(cx); return; }
    if (props()?.create) { this.overlay = new NameDialog(cx); return; }
    if (props()?.remove) { this.overlay = new DeleteDialog(cx); return; }
    this.preview = new Preview();
    const view = props()?.view;
    if (view) { this.large = view; this.preview.raw = view.raw; this.preview.open(view.path, view.on, cx, view); if (view.pdf) { this.handle = cx.focus_handle(); this.handle.focus(); } return; }
    this.id = `${Date.now()}-${Math.random()}`;
    this.uploads = this.deletes = 0;
    this.saved = new Map();
    this.treeScroll = ScrollHandle.new();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = (await directory(under(root, path), on)).filter(e => !isTemporary(e.name));
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx) {
    this.file = path;
    if (path && cx) this.preview.open(under(this.root, path), this.on, cx);
    else this.preview.clear();
  }

  target(path, dir) {
    return { from: this.id, key: this.context.key, root: this.root, on: this.on, path, dir };
  }

  // 選單和視窗關掉後它們的工作會中斷，所以結果由面板接手。
  takeRequest(cx) {
    const request = shared(REQUEST);
    if (request?.from !== this.id || request.id === this.lastRequest) return;
    this.lastRequest = request.id;
    setShared(REQUEST, null);
    const context = this.context;
    if (request.action === "copied") { notify({ title: "已複製", body: request.text, level: "success", timeout: 2500 }); return; }
    if (request.action === "delete") { this.delete(request, cx); return; }
    if (request.key !== context.key) return;
    if (request.action === "created") cx.spawn(async cx => { await this.reveal(request.folder, context); cx.notify(); });
    if (request.action === "paste") this.upload(async () => {
      const files = await copiedFiles();
      if (!files.length) throw new Error("沒有可以貼上的檔案。先在檔案總管選檔案並按 Ctrl+C，再貼一次。");
      return files;
    }, request.folder, cx);
  }

  async reveal(folder, context) {
    if (!this.current(context)) return;
    if (folder) this.folders.add(folder);
    context.catchUp = true;
    try { await this.loadFolder(folder, context); }
    catch (e) { if (this.current(context)) this.error = String(e); }
  }

  upload(getFiles, folder, cx) {
    const { context, root, on } = this;
    this.uploads++;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const names = await upload(await getFiles(), absolute(root, folder, on), on);
        notify({ title: names.length === 1 ? `已放入 ${names[0]}` : `已放入 ${names.length} 個項目`,
          body: `${on ? `${on}：` : ""}${absolute(root, folder, on)}`, level: "success", timeout: 5000 });
        await this.reveal(folder, context);
      } catch (e) { notify({ title: "檔案沒有放進去", body: String(e?.message ?? e), level: "error" }); }
      finally { this.uploads--; cx.notify(); }
    });
  }

  delete({ root, path, on, dir, key }, cx) {
    const name = path.split("/").pop(), folder = path.split("/").slice(0, -1).join("/");
    this.deletes++;
    cx.spawn(async cx => {
      try {
        await remove(absolute(root, path, on), dir, on);
        notify({ title: `已刪除 ${name}`, level: "success", timeout: 3000 });
      } catch (e) { notify({ title: `${name} 沒有刪除，或只刪掉一部分`, body: String(e?.message ?? e), level: "error" }); }
      finally {
        this.deletes--;
        const context = this.context;
        if (context.key === key) {
          // 已經不在的資料夾如果還算展開，整個清單會讀取失敗。
          for (const open of [...this.folders]) if (open === path || open.startsWith(path + "/")) { this.folders.delete(open); this.entries.delete(open); }
          await this.reveal(folder, context);
        }
        cx.notify();
      }
    });
  }

  expand() {
    const { picture, raw } = this.preview, pdf = this.preview.pdf;
    openOverlay({ mod: "files-preview", kind: "dialog", width: 0.94, height: 0.94,
      props: { view: { path: under(this.root, this.file), on: this.on, picture, raw,
        ...(pdf && picture ? { pdf: { id: pdf.id, page: pdf.page, count: pdf.count } } : {}) } } });
  }

  renderLarge(t) {
    return v_flex().id("files-large")
      .when(Boolean(this.handle), el => el.track_focus(this.handle).on_key_down((e, cx) => {
        const by = { left: -1, pageup: -1, right: 1, pagedown: 1 }[e.key];
        if (!by) return;
        this.preview.turn(by, cx);
        cx.stop_propagation();
      }))
      .size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(14)
      .child(h_flex().h(40).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(13).child(this.large.path.split(/[\\/]/).pop()))
        .child(this.preview.toolbar(null))
        .child(div().id("files-large-close").px(6).cursor_pointer().text_color(t.muted).on_click(() => closeOverlay(props().overlay)).child("✕")))
      .child(this.preview.body(null));
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu(this.target(path, entry.dir)); })
        .on_drop((e, cx) => { cx.stop_propagation(); this.upload(() => e.paths, entry.dir ? path : prefix, cx); })
        .drag_paths([absolute(this.root, path, this.on)], { on: this.on })
        .child(entry.dir ? svg(`mods/files-preview/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-preview/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (this.overlay) return this.overlay.render(theme());
    if (this.large) return this.renderLarge(theme());
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    this.takeRequest(cx);
    const t = theme();
    const expand = () => this.expand();
    const bare = props()?.bare === true;
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(this.file?.split("/").pop() ?? this.root?.split(/[\\/]/).pop() ?? ""))
        .when(!this.file && Boolean(this.root), el => el.child(div().id("files-add").px(6).cursor_pointer().rounded(5).text_size(15).text_color(t.muted)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(() => openMenu(this.target("", true))).child("＋")))
        .when(Boolean(this.file), el => el.child(this.preview.toolbar(expand))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").track_scroll(this.treeScroll).flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .when(Boolean(this.root), el => el.on_mouse_down("right", () => openMenu(this.target("", true)))
          .on_drop((e, cx) => this.upload(() => e.paths, "", cx)))
        .children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.preview.body(expand)))
      .when(this.uploads > 0, el => el.child(div().flex_none().px(14).py(7).border_t(1).border_color(t.border).text_size(12).text_color(t.muted).child("正在複製檔案…")))
      .when(this.deletes > 0, el => el.child(div().flex_none().px(14).py(7).border_t(1).border_color(t.border).text_size(12).text_color(t.muted).child("正在刪除…")));
  }
}
