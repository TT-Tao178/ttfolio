/**
 * 原生模块 ABI 守卫（第 117 轮）。
 *
 * 背景：better-sqlite3 是 C++ 编译出的 .node，只能匹配**一个** NODE_MODULE_VERSION。
 * 本机 Node 22 = 127，Electron 44 = 149，而磁盘上只有一份文件——
 * `npm rebuild` 归 Node，`electron-rebuild` 归 Electron，谁最后编译就归谁。
 * 跑错宿主时的报错是「was compiled against a different Node.js version」，
 * 看起来极像"库损坏"，很容易误删数据库重来，所以要在这里拦死。
 *
 * 用法：
 *   node scripts/check-abi.mjs                 # 检查当前 Node 能否加载（默认 --for=node）
 *   node scripts/check-abi.mjs --for=electron  # 检查 Electron 运行时能否加载
 *   node scripts/check-abi.mjs --fix           # 不匹配时自动重编（Node）
 *   node scripts/check-abi.mjs --for=electron --fix
 *
 * 退出码：0 匹配（或修复成功）；1 不匹配且未修复/修复失败。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const args = process.argv.slice(2);
const target = (() => {
  const raw = args.find((a) => a.startsWith('--for='));
  if (raw !== undefined) return raw.slice('--for='.length);
  const i = args.indexOf('--for');
  return i >= 0 ? (args[i + 1] ?? 'node') : 'node';
})();
const fix = args.includes('--fix');
const quiet = args.includes('--quiet');

if (target !== 'node' && target !== 'electron') {
  console.error(`[abi] 未知目标运行时：${target}（只支持 node / electron）`);
  process.exit(1);
}

const ROOT = process.cwd();
const BINARY = path.join(ROOT, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');

/** 目标运行时的可执行文件与环境 */
function runtime() {
  if (target === 'node') {
    return { cmd: process.execPath, env: { ...process.env }, label: 'Node' };
  }
  const exe = path.join(
    ROOT,
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron',
  );
  if (!fs.existsSync(exe)) {
    console.error(`[abi] 找不到 Electron 可执行文件：${exe}（先 npm install）`);
    process.exit(1);
  }
  // ELECTRON_RUN_AS_NODE：让 Electron 以 Node 模式跑，才能拿到它的 process.versions.modules
  return { cmd: exe, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, label: 'Electron' };
}

/** 真正打开一次内存库——只 require 不够，ABI 问题有时在实例化时才炸 */
const PROBE = `
try {
  const D = require('better-sqlite3');
  const db = new D(':memory:');
  db.prepare('select 1 as x').get();
  db.close();
  console.log('ABI_OK ' + process.versions.modules);
} catch (e) {
  // 错误信息里带换行（路径 + 提示），压成一行并截断，读日志时能直接看到关键信息
  const msg = String(e && e.message ? e.message : e).replace(/\\s+/g, ' ').slice(0, 220);
  console.log('ABI_BAD ' + process.versions.modules + ' :: ' + msg);
  process.exit(1);
}
`;

function probe() {
  const { cmd, env, label } = runtime();
  const r = spawnSync(cmd, ['-e', PROBE], { cwd: ROOT, env, encoding: 'utf8' });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (out.includes('ABI_OK')) {
    const abi = out.match(/ABI_OK (\d+)/)?.[1] ?? '?';
    return { ok: true, abi, runtime: label, detail: '' };
  }
  const line = out.split('\n').find((l) => l.includes('ABI_BAD')) ?? out.split('\n')[0] ?? '';
  return { ok: false, abi: '?', runtime: label, detail: line.replace('ABI_BAD ', '') };
}

function rebuild() {
  const run = (cmd, cmdArgs) =>
    spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (!quiet) process.stdout.write(`[abi] 正在为 ${target} 重新编译 better-sqlite3…\n`);
  if (target === 'node') return run('npm', ['rebuild', 'better-sqlite3']).status === 0;
  return run('npx', ['electron-rebuild', '-f', '-o', 'better-sqlite3']).status === 0;
}

/**
 * Windows 上 .node 被运行中的进程占用时，node-gyp 覆盖会 EPERM。
 * 把旧文件挪走再编一次（挪走不删，失败还可还原），编成功后删掉。
 */
function rebuildWithUnlockRetry() {
  if (rebuild()) return true;
  if (!fs.existsSync(BINARY)) return false;
  const parked = `${BINARY}.locked-${Date.now()}`;
  try {
    fs.renameSync(BINARY, parked);
    if (!quiet) process.stdout.write('[abi] 旧二进制被占用，已临时挪走，重试编译…\n');
  } catch {
    return false;
  }
  const ok = rebuild();
  if (ok) {
    try {
      fs.rmSync(parked, { force: true });
    } catch {
      /* 删不掉就留着，不影响加载 */
    }
  } else {
    try {
      fs.renameSync(parked, BINARY);
    } catch {
      /* 还原失败也没更好的办法，报错已足够 */
    }
  }
  return ok;
}

const first = probe();
if (first.ok) {
  if (!quiet) process.stdout.write(`[abi] ✓ ${first.runtime} ABI ${first.abi} 与 better-sqlite3 匹配\n`);
  process.exit(0);
}

if (!quiet) {
  process.stdout.write(`[abi] ✗ ${first.runtime} 无法加载 better-sqlite3\n`);
  process.stdout.write(`[abi]   ${first.detail}\n`);
}

if (!fix) {
  const hint = target === 'node' ? 'npm rebuild better-sqlite3' : 'npx electron-rebuild -f -o better-sqlite3';
  console.error(`[abi] 修复方式：${hint}，或加 --fix 让本脚本自动处理`);
  process.exit(1);
}

if (!rebuildWithUnlockRetry()) {
  console.error(`[abi] 重新编译失败（${target}）。常见原因：进程占用 .node 或缺少编译工具链。`);
  process.exit(1);
}

const second = probe();
if (!second.ok) {
  console.error(`[abi] 重编后仍不匹配：${second.detail}`);
  process.exit(1);
}
process.stdout.write(`[abi] ✓ 已修复：${second.runtime} ABI ${second.abi}\n`);
