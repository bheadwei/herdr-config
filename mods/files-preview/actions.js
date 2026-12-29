// 在面板所在的機器上新增、複製、上傳檔案。同名時一律不覆蓋。
import { Buffer } from "buffer";
import { exec, hc, window, settings } from "herdr";

const EXISTS = 17;
// exec 的上限。
const TEN_MINUTES = 600_000;
/** 上傳中的暫存資料夾，檔案清單不顯示。 */
export const isTemporary = name => name.startsWith(".herdr-upload.");

/** 這台電腦上的 Windows 路徑（不是遠端，也不是 WSL）。 */
export const isWindows = on => !on && window()?.platform === "windows" && !settings()?.wsl;
export const under = (root, path) => path ? `${root.endsWith("/") ? root : root + "/"}${path}` : root;
/** 給人看、給終端機用的絕對路徑。 */
export const absolute = (root, path, on) => isWindows(on) ? under(root, path).replace(/\//g, "\\") : under(root, path);

/** 名稱不能用時回傳原因，可以用時是 null。 */
export function nameProblem(name, on) {
  if (!name) return "請輸入名稱";
  if (name === "." || name === ".." || /[/\u0000-\u001f]/.test(name)) return "名稱不能包含 / 或換行";
  if (isWindows(on) && (/[\\<>:"|?*]/.test(name) || /[. ]$/.test(name))) return "名稱不能包含 \\ < > : \" | ? *，也不能用句點結尾";
  return null;
}

const failure = r => new Error((r.stderr || r.stdout || `結束代碼 ${r.code}`).trim());

// 參數用 base64 傳：PowerShell 把彎引號也當引號，直接放進指令要另外跳脫。
async function powershell(script, input, options) {
  const data = Buffer.from(JSON.stringify(input), "utf8").toString("base64");
  const command = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); "
    + `$in = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))); `
    + `try { ${script} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  return exec("powershell", ["-NoProfile", "-NonInteractive", "-STA", "-Command", command], options);
}

const CREATE = 'if [ -e "$1" ] || [ -L "$1" ]; then exit 17; fi; if [ "$2" = dir ]; then mkdir "$1"; else set -C; : > "$1"; fi';
const CREATE_WINDOWS = "if ([IO.File]::Exists($in.path) -or [IO.Directory]::Exists($in.path)) { exit 17 }; "
  + "if ($in.dir) { [void][IO.Directory]::CreateDirectory($in.path) } else { [IO.File]::Open($in.path, 'CreateNew').Close() }";

/** 新增空檔案或資料夾；已經有同名的會丟出錯誤。 */
export async function create(path, dir, on) {
  const r = isWindows(on)
    ? await powershell(CREATE_WINDOWS, { path, dir })
    : await exec("sh", ["-c", CREATE, "create", path, dir ? "dir" : "file"], { on });
  if (r.code === EXISTS) throw new Error("已經有同名的檔案或資料夾");
  if (r.code !== 0) throw failure(r);
}

// 舊版 scp 會讓遠端 shell 再解析一次目的地，所以用 /tmp 底下沒有空白和中文的連結指過去。
const PREPARE = 'tmp=$(mktemp -d "$1/.herdr-upload.XXXXXX") || exit 1; link=/tmp/${tmp##*/.}; '
  + 'ln -s "$tmp" "$link" || { rmdir "$tmp"; exit 1; }; printf "%s\\0%s" "$tmp" "$link"';
// 參數：放到哪個資料夾、mv 或 cp、要放進去的項目。印出最後用的名稱。
const PLACE = 'dir=$1 how=$2; shift 2; for p in "$@"; do name=${p##*/} base=${p##*/} ext= n=1; to=$name; '
  + 'if [ ! -d "$p" ]; then case "$name" in ?*.*) base=${name%.*} ext=.${name##*.};; esac; fi; '
  + 'while [ -e "$dir/$to" ] || [ -L "$dir/$to" ]; do to="$base ($n)$ext"; n=$((n+1)); done; '
  + 'if [ "$how" = mv ]; then mv -n -- "$p" "$dir/$to" || exit 1; else cp -R -- "$p" "$dir/$to" || exit 1; fi; printf "%s\\0" "$to"; done';
const PLACE_ALL = 'tmp=$1 dir=$2; set --; for p in "$tmp"/* "$tmp"/.[!.]* "$tmp"/..?*; do if [ -e "$p" ] || [ -L "$p" ]; then set -- "$@" "$p"; fi; done; '
  + `set -- "$dir" mv "$@"; ${PLACE}`;
const COPY_WINDOWS = "foreach ($p in $in.files) { $folder = [IO.Directory]::Exists($p); $name = [IO.Path]::GetFileName($p.TrimEnd('\\')); "
  + "$base = $name; $ext = ''; if (-not $folder -and $name.LastIndexOf('.') -gt 0) { $ext = [IO.Path]::GetExtension($name); $base = $name.Substring(0, $name.Length - $ext.Length) }; "
  + "$to = $name; $n = 1; while ([IO.File]::Exists([IO.Path]::Combine($in.dir, $to)) -or [IO.Directory]::Exists([IO.Path]::Combine($in.dir, $to))) { $to = $base + ' (' + $n + ')' + $ext; $n++ }; "
  + "$dest = [IO.Path]::Combine($in.dir, $to); "
  + "if ($folder) { if (($in.dir.TrimEnd('\\') + '\\').StartsWith($p.TrimEnd('\\') + '\\', 'OrdinalIgnoreCase')) { throw '不能把資料夾複製到它自己裡面' }; Copy-Item -LiteralPath $p -Destination $dest -Recurse } "
  + "else { [IO.File]::Copy($p, $dest) }; [Console]::Write($to + [char]0) }";

const names = r => { if (r.code !== 0) throw failure(r); return r.stdout.split("\0").filter(Boolean); };

async function sshTarget(machine) {
  const r = await hc(["machine", "ls", "--json"]);
  if (r.code !== 0) throw failure(r);
  const target = JSON.parse(r.stdout).machines?.find(m => m.name === machine)?.target;
  if (!target) throw new Error(`找不到 ${machine} 的 SSH 位址`);
  return target;
}

async function scp(files, target, folder) {
  const to = target.startsWith("ssh://") ? `scp://${target.slice(6).replace(/\/+$/, "")}/${folder}/` : `${target}:${folder}/`;
  const args = ["-r", "-q", "-B", "-o", "ConnectTimeout=15", "--", ...files, to], options = { timeout: TEN_MINUTES };
  // Git 附的 scp 會把 D:\ 當成主機名稱，所以先找 Windows 內建的。
  if (window()?.platform === "windows" && !settings()?.wsl) {
    try { return await exec("C:\\Windows\\System32\\OpenSSH\\scp.exe", args, options); }
    catch (e) { if (!String(e).includes("not found")) throw e; }
  }
  return exec("scp", args, options);
}

/** 把這台電腦上的檔案或資料夾放進 dir（在 on 那台），回傳最後用的名稱。 */
export async function upload(files, dir, on) {
  if (!on) {
    return names(isWindows(on)
      ? await powershell(COPY_WINDOWS, { files, dir }, { timeout: TEN_MINUTES })
      : await exec("sh", ["-c", PLACE, "place", dir, "cp", ...files], { timeout: TEN_MINUTES }));
  }
  const target = await sshTarget(on);
  const [tmp, link] = names(await exec("sh", ["-c", PREPARE, "prepare", dir], { on }));
  try {
    const sent = await scp(files, target, link);
    if (sent.code !== 0) throw failure(sent);
    return names(await exec("sh", ["-c", PLACE_ALL, "place", tmp, dir], { on, timeout: TEN_MINUTES }));
  } finally {
    await exec("sh", ["-c", 'rm -f -- "$2"; rm -rf -- "$1"', "clean", tmp, link], { on }).catch(e => console.warn(`files-preview: ${tmp}: ${e}`));
  }
}

const RECYCLE = "Add-Type -AssemblyName Microsoft.VisualBasic; $files = [Microsoft.VisualBasic.FileIO.FileSystem]; "
  + "if ($in.dir) { $files::DeleteDirectory($in.path, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { $files::DeleteFile($in.path, 'OnlyErrorDialogs', 'SendToRecycleBin') }";

/** 這台 Windows 移到資源回收筒；其他機器直接刪除，救不回來。 */
export async function remove(path, dir, on) {
  const r = isWindows(on)
    ? await powershell(RECYCLE, { path, dir }, { timeout: TEN_MINUTES })
    : await exec("rm", ["-rf", "--", path], { on, timeout: TEN_MINUTES });
  if (r.code !== 0) throw failure(r);
}

/** 檔案總管按 Ctrl+C 複製的檔案；沒有的話是空陣列。 */
export async function copiedFiles() {
  const r = await powershell("Add-Type -AssemblyName System.Windows.Forms; foreach ($p in [Windows.Forms.Clipboard]::GetFileDropList()) { [Console]::Write($p + [char]0) }", {});
  return names(r);
}
