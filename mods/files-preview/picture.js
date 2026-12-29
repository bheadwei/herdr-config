// Herdr 的 image() 只讀得到自己資料夾裡的檔案，所以先把圖片（本機或遠端）存一份到 data/files-preview。
import { Buffer } from "buffer";
import * as fs from "fs/promises";
import { exec, appHome, window, settings } from "herdr";

const EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"];
// exec 最多回傳 8 MiB，base64 會讓資料變大 1/3。
const MAX_BYTES = 6_000_000;
const KEEP = 10;
const FOLDER = "data/files-preview";

export const extension = path => path.split(/[\\/]/).pop().split(".").pop().toLowerCase();
export const isPicture = path => EXTENSIONS.includes(extension(path));

const SH = 'n=$(wc -c < "$1") || exit 1; if [ "$n" -gt "$2" ]; then echo "$n"; exit 3; fi; base64 < "$1"';
// PowerShell 把彎引號也當引號，路徑改用字元碼傳就不用跳脫。
const powershell = path => `$p = -join [char[]]@(${Array.from({ length: path.length }, (_, i) => path.charCodeAt(i)).join(",")}); `
  + `$n = (Get-Item -LiteralPath $p -ErrorAction Stop).Length; if ($n -gt ${MAX_BYTES}) { $n; exit 3 }; [Convert]::ToBase64String([IO.File]::ReadAllBytes($p))`;

async function readBase64(path, on) {
  const windows = () => exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", powershell(path)], { on });
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windows();
  try { return await exec("sh", ["-c", SH, "picture", path, String(MAX_BYTES)], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windows();
    throw e;
  }
}

function jpegSize(b) {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b[i + 7] << 8 | b[i + 8], b[i + 5] << 8 | b[i + 6]];
    i += 2 + (b[i + 2] << 8 | b[i + 3]);
  }
  return null;
}

function svgSize(text) {
  const tag = text.match(/<svg\b[^>]*>/i)?.[0] ?? "";
  const box = tag.match(/\bviewBox\s*=\s*["']([^"']+)/i)?.[1].trim().split(/[ ,]+/).map(Number);
  const side = name => Number(tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`, "i"))?.[1]);
  return [side("width") || box?.[2] || 300, side("height") || box?.[3] || 150];
}

/** [寬, 高]（像素）；認不出格式時是 null。看檔案內容，不看副檔名。 */
export function pictureSize(b) {
  const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
  const le16 = i => b[i] | b[i + 1] << 8, le24 = i => le16(i) | b[i + 2] << 16;
  const le32 = i => le24(i) | b[i + 3] << 24, be32 = i => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0;
  if (ascii(1, 4) === "PNG") return [be32(16), be32(20)];
  if (b[0] === 0xff && b[1] === 0xd8) return jpegSize(b);
  if (ascii(0, 3) === "GIF") return [le16(6), le16(8)];
  if (ascii(0, 2) === "BM") return [le32(18), Math.abs(le32(22))];
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    const kind = ascii(12, 16);
    if (kind === "VP8X") return [1 + le24(24), 1 + le24(27)];
    if (kind === "VP8L") return [1 + (le32(21) & 0x3fff), 1 + (le32(21) >>> 14 & 0x3fff)];
    return [le16(26) & 0x3fff, le16(28) & 0x3fff];
  }
  return null;
}

async function dropOld(folder) {
  const names = (await fs.readdir(folder)).sort();
  for (const name of names.slice(0, Math.max(0, names.length - KEEP))) await fs.unlink(`${folder}/${name}`);
}

/** 存一份圖片，回傳 { path, width, height }；錯誤訊息可以直接給使用者看。 */
export async function loadPicture(path, on) {
  const r = await readBase64(path, on);
  if (r.code === 3) throw new Error(`圖片太大（${(Number(r.stdout) / 1e6).toFixed(1)} MB），預覽上限是 ${MAX_BYTES / 1e6} MB`);
  if (r.code !== 0) {
    console.warn(`files-preview: ${path}: ${r.stderr.trim()}`);
    throw new Error("讀不到這張圖片（可能已經刪除，或沒有讀取權限）");
  }
  const bytes = Buffer.from(r.stdout.replace(/\s/g, ""), "base64"), ext = extension(path);
  const size = ext === "svg" ? svgSize(bytes.toString("utf8")) : pictureSize(bytes);
  if (!size || !(size[0] > 0 && size[1] > 0)) throw new Error("這個檔案不是能顯示的圖片，或已經損壞");
  const folder = `${appHome()}/${FOLDER}`, name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(`${folder}/${name}`, bytes);
  await dropOld(folder);
  return { path: `${FOLDER}/${name}`, width: size[0], height: size[1] };
}
