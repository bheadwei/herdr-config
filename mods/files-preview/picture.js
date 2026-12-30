// Herdr 的 image() 只讀得到自己資料夾裡的檔案，所以先把圖片（本機或遠端）存一份到 data/files-preview。
import { Buffer } from "buffer";
import * as fs from "fs/promises";
import { exec, appHome, window, settings } from "herdr";

const EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"];
// exec 最多收 8 MiB。從遠端回來的資料，Herdr 會再包一次 base64，所以總共變大約 1.8 倍。
const CHUNK = 4_000_000;
const MAX_BYTES = 6_000_000;
const KEEP = 10;
const FOLDER = "data/files-preview";

export const extension = path => path.split(/[\\/]/).pop().split(".").pop().toLowerCase();
export const isPicture = path => EXTENSIONS.includes(extension(path));

const SH = 'n=$(wc -c < "$1") || exit 1; if [ "$n" -gt "$2" ]; then echo "$n"; exit 3; fi; tail -c "+$(($3 + 1))" "$1" | head -c "$4" | base64';
// PowerShell 把彎引號也當引號，路徑改用字元碼傳就不用跳脫。
const powershell = (path, limit, from) => `$p = -join [char[]]@(${Array.from({ length: path.length }, (_, i) => path.charCodeAt(i)).join(",")}); `
  + `$n = (Get-Item -LiteralPath $p -ErrorAction Stop).Length; if ($n -gt ${limit}) { $n; exit 3 }; `
  + `$f = New-Object IO.FileStream $p, 'Open', 'Read', 'ReadWrite'; $null = $f.Seek(${from}, 'Begin'); $b = New-Object byte[] ([Math]::Max(0, [Math]::Min(${CHUNK}, $n - ${from}))); `
  + `$i = 0; while ($i -lt $b.Length) { $r = $f.Read($b, $i, $b.Length - $i); if (!$r) { exit 1 }; $i += $r }; [Convert]::ToBase64String($b)`;

async function readBase64(path, on, limit, from) {
  const windows = () => exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", powershell(path, limit, from)], { on });
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windows();
  try { return await exec("sh", ["-c", SH, "picture", path, String(limit), String(from), String(CHUNK)], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windows();
    throw e;
  }
}

function join(parts) {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

/** 讀整個檔案（本機或遠端），大檔分段讀。`kind` 用在給使用者看的錯誤訊息。 */
export async function readBytes(path, on, limit, kind) {
  const parts = [];
  for (let from = 0; ; from += CHUNK) {
    const r = await readBase64(path, on, limit, from);
    if (r.code === 3) throw new Error(`這${kind}太大（${(Number(r.stdout) / 1e6).toFixed(1)} MB），預覽上限是 ${limit / 1e6} MB`);
    if (r.code !== 0) {
      console.warn(`files-preview: ${path}: ${r.stderr.trim()}`);
      throw new Error(`讀不到這${kind}（可能已經刪除，或沒有讀取權限）`);
    }
    const part = Buffer.from(r.stdout.replace(/\s/g, ""), "base64");
    parts.push(part);
    if (part.length < CHUNK) return parts.length === 1 ? part : join(parts);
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
  const bytes = await readBytes(path, on, MAX_BYTES, "張圖片"), ext = extension(path);
  const size = ext === "svg" ? svgSize(bytes.toString("utf8")) : pictureSize(bytes);
  if (!size || !(size[0] > 0 && size[1] > 0)) throw new Error("這個檔案不是能顯示的圖片，或已經損壞");
  const folder = `${appHome()}/${FOLDER}`, name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(`${folder}/${name}`, bytes);
  await dropOld(folder);
  return { path: `${FOLDER}/${name}`, width: size[0], height: size[1] };
}
