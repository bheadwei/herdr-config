// PDF（或轉成 PDF 的 Office 檔案）先存一份到 data/files-preview-pdf，再請 Windows 內建的 PDF 功能把要看的那一頁畫成圖片。
import * as fs from "fs/promises";
import { exec, appHome, window } from "herdr";
import { isOffice, officeToPdf } from "./office.js";
import { extension, pictureSize, readBytes } from "./picture.js";

const MAX_BYTES = 60_000_000;
const KEEP = 3;
const FOLDER = "data/files-preview-pdf";

export const isPdf = path => extension(path) === "pdf";

const idOf = name => name.split(/[.-]/)[0];

async function dropOld(folder) {
  const names = await fs.readdir(folder);
  const keep = new Set([...new Set(names.map(idOf))].sort().slice(-KEEP));
  for (const name of names) if (!keep.has(idOf(name))) await fs.unlink(`${folder}/${name}`);
}

/** 存一份 PDF 或 Office 檔案，回傳之後給 drawPage 用的代號；錯誤訊息可以直接給使用者看。 */
export async function loadPdf(path, on) {
  if (window()?.platform !== "windows") throw new Error("PDF 預覽只能在 Windows 版的 Herdr 使用");
  const bytes = await readBytes(path, on, MAX_BYTES, "個檔案");
  const folder = `${appHome()}/${FOLDER}`, id = String(Date.now());
  await fs.mkdir(folder, { recursive: true });
  if (isOffice(path)) {
    const source = `${folder}/${id}.${extension(path)}`;
    await fs.writeFile(source, bytes);
    try { await officeToPdf(source, `${folder}/${id}.pdf`); }
    finally { await fs.unlink(source).catch(() => {}); }
  } else await fs.writeFile(`${folder}/${id}.pdf`, bytes);
  await dropOld(folder);
  return id;
}

/** 把第 page 頁（從 1 開始）畫成 pixels 寬，回傳 { path, width, height, count }，count 是總頁數。 */
export async function drawPage(id, page, pixels) {
  const folder = `${appHome()}/${FOLDER}`, name = `${id}-${page}-${Math.random().toString(36).slice(2, 8)}.png`;
  const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-File", `${appHome()}/mods/files-preview/pdf.ps1`,
    "-Pdf", `${folder}/${id}.pdf`, "-Out", `${folder}/${name}`, "-Page", String(page), "-Width", String(pixels)], { timeout: 60000 });
  if (r.code === 4) throw new Error("這個 PDF 有密碼，無法預覽");
  if (r.code !== 0) {
    console.warn(`files-preview: pdf: ${r.stderr.trim()}`);
    throw new Error("無法顯示這個 PDF（可能已經損壞）");
  }
  const [width, height] = pictureSize(await fs.readFile(`${folder}/${name}`)) ?? [];
  if (!(width > 0 && height > 0)) throw new Error("這一頁畫不出來");
  return { path: `${FOLDER}/${name}`, width, height, count: Number(r.stdout.trim()) };
}
