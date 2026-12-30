// Word、Excel、PowerPoint 先用電腦上的 LibreOffice 轉成 PDF，再用 PDF 預覽顯示。
// 用自己的設定資料夾另外開一份 LibreOffice，不會動到使用者開著的文件。
import * as fs from "fs/promises";
import { exec, appHome } from "herdr";
import { extension } from "./picture.js";

const EXTENSIONS = ["doc", "docx", "docm", "dotx", "rtf", "odt", "xls", "xlsx", "xlsm", "xlsb", "ods", "ppt", "pptx", "pptm", "pps", "ppsx", "odp"];
const PROGRAMS = ["C:\\Program Files\\LibreOffice\\program\\soffice.com", "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.com"];
const PROFILE = "data/files-preview-office";
const TIMEOUT = 180_000;
const LIBRARY = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE library:library PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "library.dtd">
<library:library xmlns:library="http://openoffice.org/2000/library" library:name="Standard" library:readonly="false" library:passwordprotected="false">
 <library:element library:name="Preview"/>
</library:library>
`;

export const isOffice = path => EXTENSIONS.includes(extension(path));

const fileUrl = path => `file:///${encodeURI(path.replaceAll("\\", "/").replace(/^\//, "")).replaceAll("#", "%23")}`;

async function soffice(args) {
  for (const program of PROGRAMS) {
    try {
      return await exec(program, [`-env:UserInstallation=${fileUrl(`${appHome()}/${PROFILE}`)}`, "--headless", "--norestore", "--nologo", ...args], { timeout: TIMEOUT });
    } catch (e) {
      if (String(e).includes("was stopped")) throw new Error("這個檔案太大，轉換花太久了");
      if (!String(e).includes("cannot run")) throw e;
    }
  }
  throw new Error("預覽 Office 檔案需要先在這台電腦安裝 LibreOffice");
}

async function convert(source, target) {
  const user = `${appHome()}/${PROFILE}/user`, library = `${user}/basic/Standard`;
  // 第一次啟動會建立設定資料夾，並蓋掉裡面的巨集清單，所以先空跑一次。
  if (!await fs.exists(`${user}/registrymodifications.xcu`)) await soffice(["--terminate_after_init"]);
  await fs.mkdir(library, { recursive: true });
  await fs.writeFile(`${library}/Preview.xba`, await fs.readFile(`${appHome()}/mods/files-preview/office.xba`, "utf8"));
  await fs.writeFile(`${library}/script.xlb`, LIBRARY);
  await fs.writeFile(`${user}/job.txt`, `${fileUrl(source)}\n${fileUrl(target)}\n`);
  if (await fs.exists(`${user}/error.txt`)) await fs.unlink(`${user}/error.txt`);
  const r = await soffice(["macro:///Standard.Preview.Convert"]);
  if (await fs.exists(target)) return;
  const why = await fs.exists(`${user}/error.txt`) ? await fs.readFile(`${user}/error.txt`, "utf8") : r.stderr;
  console.warn(`files-preview: office: ${why.trim()}`);
  throw new Error("無法轉換這個檔案（可能有密碼，或已經損壞）");
}

let last = Promise.resolve();

/** 把 source 轉存成 PDF。同一個設定資料夾一次只能開一份，所以排隊轉。 */
export function officeToPdf(source, target) {
  const mine = last.then(() => convert(source, target));
  last = mine.catch(() => {});
  return mine;
}
