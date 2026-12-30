// 把這台電腦正在用的設定收回 repo：node export.mjs
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SIDE, newSide, reveal, zoom } from "./mods/side-view/tree.js";

const repo = dirname(fileURLToPath(import.meta.url));
const herdr = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");

const files = {
  "side-view": ["main.js", "tree.js", "attention.js", "wait-idle.ps1", "mod.json"],
  "desktop-toast": ["main.js", "raise.ps1", "mod.json"],
  "files-preview": ["main.js", "preview.js", "picture.js", "pdf.js", "pdf.ps1", "office.js", "office.xba", "actions.js", "dialogs.js", "mod.json", "chevron-down.svg", "chevron-right.svg", "file.svg", "folder.svg"],
};
for (const [mod, names] of Object.entries(files)) {
  mkdirSync(join(repo, "mods", mod), { recursive: true });
  for (const name of names) cpSync(join(herdr, "mods", mod, name), join(repo, "mods", mod, name));
}

// 右邊顯示哪個 agent 是這台電腦的狀態，而且會帶出機器名稱，所以換成空的選單。
const emptySide = node => node.id === SIDE
  ? { ...newSide(null), ...(node.size ? { size: node.size } : {}) }
  : node.children ? { ...node, children: node.children.map(emptySide) } : node;

const layout = JSON.parse(readFileSync(join(herdr, "layouts", "pair.json"), "utf8"));
mkdirSync(join(repo, "layouts"), { recursive: true });
writeFileSync(join(repo, "layouts", "pair.json"), JSON.stringify(emptySide(reveal(zoom(layout, null))), null, 2) + "\n");
console.log("已更新，用 git diff 看改了什麼。");
