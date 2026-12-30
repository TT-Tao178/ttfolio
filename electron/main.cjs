/**
 * ttFolio 桌面版主进程。
 *
 * 架构决策（见 PROGRESS 第十九/二十轮与 DECISIONS）：
 *  - 服务端（Fastify + SQLite）以 esbuild 打成单文件 main.cjs，**进程内 require** 启动，
 *    不 spawn 子进程：打包版用户机器上不需要系统 Node，也少一个"安装版应用 spawn 子进程"
 *    的 EDR 敏感面。服务端只监听 127.0.0.1，端口运行时探测空闲，避免与 dev 的 7717 冲突。
 *  - 系统对话框走"桥"：主进程起一个仅 127.0.0.1 + 随机 token 的 HTTP 桥，
 *    服务端 /api/dialogs/* 检测到 TTFOLIO_DIALOG_BRIDGE_* 环境变量就把弹窗请求转发过来，
 *    用 Electron 原生 dialog.showOpenDialog 弹出（替代 PowerShell + WinForms 的误报高危组合）。
 *  - 数据目录仍是 %APPDATA%\ttFolio（安装/卸载、升级、Web 模式三态共用同一份数据）。
 */
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  desktopCapturer,
  dialog,
  ipcMain,
  nativeTheme,
  nativeImage,
} = require('electron');

/**
 * screen 模块在 app ready 之前**访问即抛错**（Electron 的属性 getter 直接 throw：
 * "The 'screen' module can't be used before the app 'ready' event"）。
 * 所以不能在顶层解构，统一走这个延迟取值入口，调用点必须保证已 ready。
 */
// 临时取证（出包自检追查用）：任何未捕获异常/拒绝落盘到临时目录 boot-crash.log
process.on('uncaughtException', (e) => {
  try {
    fs.writeFileSync(path.join(process.cwd(), 'boot-crash.log'), String(e && e.stack ? e.stack : e));
  } catch {
    /* ignore */
  }
});
process.on('unhandledRejection', (e) => {
  try {
    fs.writeFileSync(
      path.join(process.cwd(), 'boot-crash.log'),
      String(e && e instanceof Error && e.stack ? e.stack : e),
    );
  } catch {
    /* ignore */
  }
});

/**
 * 这个 URL 是不是"应用自己"（本机回环上的页面）。
 * 用于窗口打开/导航白名单：只有它允许留在 Electron 内，其余交系统浏览器。
 */
function isLocalAppUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function getScreen() {
  return require('electron').screen;
}
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const path = require('node:path');
const { attachContextMenu } = require('./context-menu.cjs');

// 打包版（Windows GUI 子系统）没有控制台：往 stdout/stderr 写会抛 EPIPE。
// 未处理时 Node 当作未捕获异常，Electron 直接弹「A JavaScript error occurred in the
// main process」把应用顶掉（真实踩过：pino 写日志触发）。这里提前挂 error 监听吸收；
// 在终端里运行时输出照旧，不受影响。
for (const stdStream of [process.stdout, process.stderr]) {
  if (stdStream !== null && typeof stdStream.on === 'function' && stdStream.listenerCount('error') === 0) {
    stdStream.on('error', () => {});
  }
}

// TTFOLIO_DATA_DIR 隔离数据目录时（自检冒烟 / 多数据目录测试），userData 也跟着隔离——
// 单实例锁按 userData 区分，否则冒烟实例会被用户正在使用的安装版持锁挡掉（启动即退出，
// verify-dist-electron 因此误报「启动冒烟失败」）。
if (process.env['TTFOLIO_DATA_DIR'] !== undefined && process.env['TTFOLIO_DATA_DIR'] !== '') {
  app.setPath('userData', path.join(process.env['TTFOLIO_DATA_DIR'], 'electron-userData'));
}

/**
 * 「以管理员身份重启」的第二次启动标记（管理员窗口接管，T-131 补充）。
 * 带这个参数启动时跳过单实例锁：旧实例要等它起来后立刻退出，若先锁上会把它挡死
 * （表现为点了按钮、UAC 过了、窗口什么都没变）。双实例并存窗口只有几百毫秒，
 * 且旧实例此时已进入退出流程、不再写库。
 */
const ELEVATED_RETRY = process.argv.includes('--ttfolio-embed-retry');

if (!ELEVATED_RETRY && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
/**
 * 托盘常驻（T-152）。
 * 语义：开关开 = 点 × 只隐藏窗口、进程与正在跑的分析都留着；关 = 点 × 直接退出（旧行为）。
 * 设置的真源在服务端 settings（close_to_tray），主进程这边只做两件事：
 *   ① 启动时读 userData/prefs.json 的缓存（渲染层还没加载，必须有个冷启动值）；
 *   ② 渲染层每次把权威值推过来（tt:set-close-to-tray）就更新并落盘。
 * 为什么不直接让主进程查库：那是另一个进程的 SQLite（单写连接在服务进程里），
 * 主进程去读会撞锁；而 HTTP 又要等服务和 token 就绪，冷启动时序太脆。
 */
let closeToTray = true;
let isQuitting = false;
let tray = null;
let trayHintShown = false;

function prefsFile() {
  return path.join(app.getPath('userData'), 'prefs.json');
}
function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
  } catch {
    return {};
  }
}
function writePrefs(patch) {
  try {
    const next = { ...readPrefs(), ...patch };
    fs.mkdirSync(path.dirname(prefsFile()), { recursive: true });
    fs.writeFileSync(prefsFile(), JSON.stringify(next, null, 2));
  } catch {
    /* 偏好写不进去不该影响运行 */
  }
}
function trayIconPath() {
  return path.join(__dirname, 'build', 'icon.ico');
}
function showMainWindow() {
  if (win === null || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  try {
    if (embedHost !== null) embedHost.setVisible(true);
  } catch {
    /* 寄宿不可用不影响显示主窗口 */
  }
}
function createTray() {
  if (tray !== null) return;
  const image = nativeImage.createFromPath(trayIconPath());
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip('TT项目管理工作台');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => showMainWindow() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
}
function destroyTray() {
  if (tray === null) return;
  try {
    tray.destroy();
  } catch {
    /* 已销毁 */
  }
  tray = null;
}
/** 第一次隐藏时提示一次（Windows 气泡；失败静默）。 */
function hintTrayOnce() {
  if (trayHintShown || tray === null) return;
  trayHintShown = true;
  writePrefs({ trayHintShown: true });
  try {
    tray.displayBalloon({
      title: '仍在后台运行',
      content:
        '点击托盘图标可以重新打开；右键托盘图标可以退出。不想这样可在「设置 → 外观 → 关闭窗口」改回直接退出。',
    });
  } catch {
    /* 部分环境不支持气泡 */
  }
}

// 主题跟随（第 34 轮；第 89 轮扩展）：渲染层在主题设置变化/首帧时经 preload 桥上报，主进程切
// nativeTheme.themeSource——Windows 原生标题栏颜色随 shouldUseDarkColors 走，
// 深色主题下标题栏不再恒白。oled 属深色系按 dark 处理；未知值回 system（跟随操作系统），
// 防渲染层异常值把标题栏钉死。浏览器/Web 模式无此桥，纯网页不受影响。
// 第 89 轮起窗口用 titleBarOverlay（系统 ─□× 画在顶栏行内），overlay 的底色/符号色
// 随第二参数同步（渲染层从 theme/tokens.ts 取色，保持 C-50 单一来源）；校验只收
// 不透明 #rrggbb，异常值忽略不动，绝不 throw（沿用本文件 handler 惯例）。
const TITLEBAR_HEX_RE = /^#[0-9a-fA-F]{6}$/;
ipcMain.on('tt:theme-changed', (_event, mode, overlay) => {
  const map = {
    light: 'light',
    dark: 'dark',
    oled: 'dark',
    cyberpunk: 'dark',
    sketch: 'light',
    glass: 'light',
  };
  nativeTheme.themeSource = map[mode] ?? 'system';
  if (
    overlay &&
    typeof overlay === 'object' &&
    TITLEBAR_HEX_RE.test(String(overlay.color ?? '')) &&
    TITLEBAR_HEX_RE.test(String(overlay.symbolColor ?? ''))
  ) {
    try {
      if (win !== null && !win.isDestroyed() && typeof win.setTitleBarOverlay === 'function') {
        win.setTitleBarOverlay({ color: overlay.color, symbolColor: overlay.symbolColor });
      }
    } catch {
      /* overlay 更新失败不影响主题切换（如平台不支持） */
    }
  }
});

/**
 * 窗口寄宿（T-131 / FR-14.3 T1）：koffi 绑定 user32/ole32，全部同步调用跑在主线程。
 * koffi 加载失败（缺原生库/非 Windows）只让寄宿面板如实不可用，绝不影响启动——
 * 与 node-pty 同一姿势。mirror 直播（T-102）原样保留，是全部失败路径的降级终点。
 */
let embedHost = null;
let embedHostError = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  embedHost = require('./embed-host.cjs');
} catch (err) {
  embedHostError = err && err.message ? err.message : String(err);
}

/** 渲染层最近一次上报的面板 DIP 矩形（相对页面视口）；窗口移动/缩放/跨屏时用它重算。 */
let embedRectDip = null;
/** FR-16.8 / T-139：跨屏 DPI 重建需要重挂的 sourceId 与限流时间戳 */
let lastEmbedSourceId = null;
// FR-16.6 / T-137：寄宿会话指纹持久化（数据目录 embed-session.json；主进程单写者）
const embedSessionFile = () => {
  const env = process.env['TTFOLIO_DATA_DIR'];
  const dir = env !== undefined && env !== '' ? env : path.join(process.env['APPDATA'] || '', 'ttFolio');
  return path.join(dir, 'embed-session.json');
};
const readEmbedSession = () => {
  try {
    const raw = fs.readFileSync(embedSessionFile(), 'utf8');
    const j = JSON.parse(raw);
    if (typeof j.processPath === 'string' && typeof j.className === 'string' && j.processPath !== '') {
      return { processPath: j.processPath, className: j.className };
    }
  } catch {
    /* 无文件/坏值：视为无会话 */
  }
  return null;
};
const writeEmbedSession = (fp) => {
  try {
    fs.writeFileSync(embedSessionFile(), JSON.stringify(fp), 'utf8');
  } catch {
    /* 写失败不阻断（仅影响重启回寄宿） */
  }
};
// FR-16.10 / T-141：孤儿救援档案（attach 写 / 干净 detach 清 / 启动救援读）
const rescueFile = () => {
  const env = process.env['TTFOLIO_DATA_DIR'];
  const dir = env !== undefined && env !== '' ? env : path.join(process.env['APPDATA'] || '', 'ttFolio');
  return path.join(dir, 'embed-rescue.json');
};
const readRescue = () => {
  try {
    const raw = fs.readFileSync(rescueFile(), 'utf8');
    const j = JSON.parse(raw);
    if (typeof j.hwnd === 'number' && typeof j.className === 'string') return j;
  } catch {
    /* 无档案 */
  }
  return null;
};
const writeRescue = (fp) => {
  try {
    fs.writeFileSync(rescueFile(), JSON.stringify(fp), 'utf8');
  } catch {
    /* 写失败不阻断 */
  }
};
const clearRescue = () => {
  try {
    if (fs.existsSync(rescueFile())) fs.rmSync(rescueFile());
  } catch {
    /* 同上 */
  }
};
const clearEmbedSession = () => {
  try {
    if (fs.existsSync(embedSessionFile())) fs.rmSync(embedSessionFile());
  } catch {
    /* 同上 */
  }
};
let lastDpiRebuildAt = 0;
let dpiDebounceTimer = null;

/**
 * 面板 DIP 矩形（相对页面视口）→ **屏幕物理像素**矩形。
 * 为什么要经过 screen.dipToScreenRect：手乘 devicePixelRatio 在跨屏/异缩放时不可靠；
 * 这里先补上客户区原点（getContentBounds 是屏幕 DIP）再整块换算。
 * 注意：容器是「归属于窗口的顶层弹出窗口」（见 embed-host.cjs 头部说明），定位用屏幕坐标，
 * 不是客户区坐标——这也是 route C 与设计 §1 子窗口方案在换算上的唯一差别。
 */
function embedRectToPx(rect) {
  if (win === null || win.isDestroyed()) return null;
  try {
    const cb = win.getContentBounds();
    const phys = getScreen().dipToScreenRect(win, {
      x: cb.x + rect.x,
      y: cb.y + rect.y,
      width: rect.width,
      height: rect.height,
    });
    return { x: phys.x, y: phys.y, width: phys.width, height: phys.height };
  } catch {
    return null;
  }
}

function sanitizeDipRect(rect) {
  if (rect === null || typeof rect !== 'object') return null;
  const x = Math.round(Number(rect.x));
  const y = Math.round(Number(rect.y));
  const width = Math.round(Number(rect.width));
  const height = Math.round(Number(rect.height));
  if (![x, y, width, height].every((v) => Number.isFinite(v))) return null;
  if (width < 40 || height < 40 || width > 20000 || height > 20000) return null;
  return { x, y, width, height };
}

/** 窗口移动/缩放/最大化/跨屏 DPI 变化时，按最近一次上报的 DIP 矩形重算容器位置。 */
function syncEmbedRect() {
  if (embedHost === null || !embedHost.isAttached() || embedRectDip === null) return;
  const px = embedRectToPx(embedRectDip);
  if (px !== null) embedHost.resize(px);
}

// FR-16.8 / T-139（2026-11-07 用户点名 B 组）：跨屏缩放比变化时，容器不重建会导致
// 老式感知目标偏糊——display-metrics-changed（300ms 防抖）后比对容器/目标 DPI，
// 不一致则 detach（全量还原）→ 按新屏 DPI 重建 attach。同一目标 30s 内最多一次，
// 失败回落监控（不重试死循环）。
// screen 在 app ready 之前访问会抛错，这段注册必须推迟到 ready 之后（处理体保持不变）。
app.whenReady().then(() => {
  const screenMod = getScreen();
  if (typeof screenMod.on === 'function')
    screenMod.on('display-metrics-changed', () => {
      if (dpiDebounceTimer !== null) clearTimeout(dpiDebounceTimer);
      dpiDebounceTimer = setTimeout(() => {
        dpiDebounceTimer = null;
        try {
          if (embedHost === null || !embedHost.isAttached() || embedRectDip === null) return;
          if (win === null || win.isDestroyed()) return;
          if (lastEmbedSourceId === null) return;
          const dpis = embedHost.getDpis();
          if (dpis === null || dpis.container === 0 || dpis.target === 0 || dpis.container === dpis.target)
            return;
          if (Date.now() - lastDpiRebuildAt < 30_000) return;
          embedHost.detach();
          const px = embedRectToPx(embedRectDip);
          if (px === null) return;
          const handle = win.getNativeWindowHandle().readBigUInt64LE(0);
          const r = embedHost.attach(Number(handle), lastEmbedSourceId, px);
          lastDpiRebuildAt = Date.now();
          process.stdout.write(
            `[ttfolio-electron] embed container rebuilt for DPI change (container=${dpis.container} target=${dpis.target} ok=${r.ok})
`,
          );
          if (win !== null && !win.isDestroyed()) {
            win.webContents.send('tt:embed-host-changed', { event: 'dpi-rebuilt', ok: r.ok === true });
          }
        } catch (err) {
          process.stdout.write(
            `[ttfolio-electron] embed DPI rebuild failed: ${err && err.message ? err.message : String(err)}
`,
          );
        }
      }, 300);
    });
});

/** 退出/关窗口时的还原：与 before-quit 共用，幂等（两条路径都会触发）。 */
function detachAllEmbeds() {
  if (embedHost === null) return;
  try {
    embedHost.detachAll();
  } catch (err) {
    process.stdout.write(
      `[ttfolio-electron] embed detach failed: ${err && err.message ? err.message : err}\n`,
    );
  }
}

/**
 * 抓一帧窗口缩略图给渲染层当 poster（浮层遮挡期间顶住画面）。
 * 时序很关键：必须**在 attach 之前**抓——窗口一旦被重挂成别人的子窗口，EnumWindows 就
 * 枚举不到它了，desktopCapturer 只会返回 null（真机探针实测）。所以这里由渲染层在 attach
 * 前主动调一次，抓到的静帧随状态存在渲染层；attach 之后再抓必然失败。
 */
async function captureWindowFrame(sourceId, rect) {
  try {
    const width = Math.max(160, Math.min(1600, Math.round(Number(rect?.width) || 640)));
    const height = Math.max(90, Math.min(1200, Math.round(Number(rect?.height) || 360)));
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width, height },
      fetchWindowIcons: false,
    });
    const hit = sources.find((s) => s.id === sourceId);
    if (hit === undefined || hit.thumbnail.isEmpty()) return null;
    return hit.thumbnail.toDataURL();
  } catch {
    return null;
  }
}

if (embedHost !== null) {
  embedHost.init({
    onEvent: (payload) => {
      // FR-16.6 / T-137：目标失效（自动 detach）时清指纹，重启不再尝试回寄宿
      if (payload !== null && typeof payload === 'object' && payload.type === 'invalid') {
        clearEmbedSession();
        clearRescue();
      }
      if (win !== null && !win.isDestroyed()) win.webContents.send('tt:embed-host-changed', payload);
    },
    // 以下三项都延迟取值：调用发生在运行期，此时 app/screen/win 一定就绪
    getWorkAreas: () =>
      getScreen()
        .getAllDisplays()
        .map((d) => d.workArea),
    isHostMinimized: () => win !== null && !win.isDestroyed() && win.isMinimized(),
  });
}

/**
 * 缩略图原生解码（FR-13.5 / T-113）：渲染层给出项目内文件的绝对路径与目标最长边，
 * 主进程用 Electron 内置 nativeImage 解码并缩放（不新增原生依赖），返回 dataURL；
 * 渲染层再统一编码 WebP 交服务端落盘。任何异常一律 null（诚实回退渲染层解码）。
 * 约束：绝对路径、图片扩展名白名单、常规文件且 ≤80MB、最长边 64~4096。
 */
const THUMB_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg']);
ipcMain.handle('tt:thumb-decode', async (_event, absPath, maxPx) => {
  try {
    if (typeof absPath !== 'string' || absPath.includes('\u0000') || !path.isAbsolute(absPath)) {
      return null;
    }
    if (!THUMB_IMAGE_EXT.has(path.extname(absPath).toLowerCase())) return null;
    const pxRaw = Number(maxPx);
    const px = Number.isFinite(pxRaw) ? Math.max(64, Math.min(4096, Math.round(pxRaw))) : 640;
    const st = fs.statSync(absPath);
    if (!st.isFile() || st.size === 0 || st.size > 80 * 1024 * 1024) return null;
    const img = nativeImage.createFromPath(absPath);
    if (img.isEmpty()) return null;
    const size = img.getSize();
    const longest = Math.max(size.width, size.height);
    const scale = longest > px ? px / longest : 1;
    const resized =
      scale < 1
        ? img.resize({
            width: Math.max(1, Math.round(size.width * scale)),
            height: Math.max(1, Math.round(size.height * scale)),
            quality: 'good',
          })
        : img;
    // 网格档用 PNG 保清晰；大图档用 JPEG(88) 控制 IPC 体积（最终都会转 WebP）
    return px <= 800
      ? `data:image/png;base64,${resized.toPNG().toString('base64')}`
      : `data:image/jpeg;base64,${resized.toJPEG(88).toString('base64')}`;
  } catch {
    return null;
  }
});

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/** 对话框桥：只收本机 + 带 token 的 POST，弹原生目录/文件多选框。 */
function startDialogBridge(token) {
  const server = http.createServer((req, res) => {
    if (req.headers['x-ttfolio-bridge'] !== token) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end();
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const kind = parsed.kind === 'file' ? 'file' : 'folder';
        const r = await dialog.showOpenDialog(win, {
          title: kind === 'file' ? '选择文件（可多选）' : '选择文件夹',
          properties: kind === 'file' ? ['openFile', 'multiSelections'] : ['openDirectory'],
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ paths: r.canceled ? [] : r.filePaths }));
      } catch {
        res.writeHead(500);
        res.end();
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: typeof address === 'object' && address !== null ? address.port : 0 });
    });
  });
}

async function fetchHealth(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`);
    return r.ok;
  } catch {
    return false;
  }
}

async function boot() {
  process.stdout.write('[ttfolio-electron] booting\n');
  // 允许外部固定端口（冒烟测试/企业策略），否则运行时探测空闲端口，避免与 dev 的 7717 冲突
  const envPort = Number(process.env['TTFOLIO_PORT']);
  const appPort = Number.isFinite(envPort) && envPort > 0 ? envPort : await getFreePort();
  const bridgeToken = crypto.randomBytes(16).toString('hex');
  const bridge = await startDialogBridge(bridgeToken);
  process.env['TTFOLIO_PORT'] = String(appPort);
  process.env['TTFOLIO_MIGRATIONS_DIR'] = path.join(
    __dirname,
    '..',
    'packages',
    'server',
    'src',
    'migrations',
  );
  process.env['TTFOLIO_WEB_DIST'] = path.join(__dirname, '..', 'packages', 'web', 'dist');
  process.env['TTFOLIO_DIALOG_BRIDGE_URL'] = `http://127.0.0.1:${bridge.port}/dialog`;
  process.env['TTFOLIO_DIALOG_BRIDGE_TOKEN'] = bridgeToken;

  // 进程内启动服务端（esbuild 产物；better-sqlite3 为 external，随安装包 native 目录分发）
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(path.join(__dirname, '..', 'app', 'server', 'main.cjs'));
    process.stdout.write('[ttfolio-electron] server bundle required\n');
  } catch (err) {
    process.stdout.write(`[ttfolio-electron] server require FAILED: ${err && err.stack ? err.stack : err}\n`);
    throw err;
  }

  const deadline = Date.now() + 30000;
  let healthy = false;
  while (Date.now() < deadline && !healthy) {
    healthy = await fetchHealth(appPort);
    // 120ms 粒度：服务通常 1~2s 就绪，轮询粒度直接决定窗口出现延迟（此前 400ms 平均多等 200ms）
    if (!healthy) await new Promise((r) => setTimeout(r, 120));
  }

  const state = loadWindowState({ width: 1440, height: 900 });
  win = new BrowserWindow(withRememberedBounds(state));
  // 右键菜单：Electron 没有浏览器自带菜单，挂上主进程原生菜单（复制/剪切/粘贴/全选/复制图片/链接）
  attachContextMenu(win);
  if (state.maximized === true) win.maximize();
  /**
   * 窗口打开/导航策略（2026-11-15 体检 P2）：
   * 之前全仓没有 setWindowOpenHandler / will-navigate——前端多处 window.open('_blank')
   * 与 Markdown 外链会在**应用内**开一个无地址栏的 Electron 窗口（钓鱼友好），主窗口
   * 也能被导航到任意 URL。这里改成：本地页面允许，其余一律交系统浏览器并拒绝新窗。
   */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isLocalAppUrl(url)) return { action: 'allow' };
    void require('electron')
      .shell.openExternal(url)
      .catch(() => {
        /* 打不开外部程序不阻断 */
      });
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    // 只允许留在本机服务里（应用自身的刷新/路由），其它一律拦下并交系统浏览器
    if (isLocalAppUrl(url)) return;
    event.preventDefault();
    void require('electron')
      .shell.openExternal(url)
      .catch(() => {
        /* ignore */
      });
  });
  // 白屏治理（用户反馈）：窗口 show:false，首帧就绪（ready-to-show）才显示——
  // 此前窗口默认立即显示、内容要等 loadURL + 首屏 bundle 解析，中间全白。
  // 8 秒兜底：加载异常时窗口也得出来（宁可白屏不可无窗），并如实打日志。
  win.once('ready-to-show', () => {
    if (win !== null && !win.isDestroyed() && !win.isVisible()) win.show();
  });
  setTimeout(() => {
    if (win !== null && !win.isDestroyed() && !win.isVisible()) {
      process.stdout.write('[ttfolio-electron] ready-to-show timeout, force show\n');
      win.show();
    }
  }, 8000);
  // 'close'（而非 'closed'）时保存——此时 win 引用仍在，getNormalBounds 可读。
  // 寄宿还原必须挂在这里（设计 P0-3）：等到 before-quit 时 BrowserWindow 的 HWND 已销毁，
  // 子窗口会被一起带走，正好命中"退出把用户窗口带走"这个最怕的情况。
  win.on('close', (event) => {
    // 托盘常驻（T-152）：点 × 只隐藏，**不能 detach**——寄宿的用户窗口要跟着父窗口一起藏起来，
    // 等真正退出（托盘菜单/系统关机）时再还原，否则用户会以为窗口被关掉了。
    if (closeToTray && !isQuitting) {
      event.preventDefault();
      try {
        if (embedHost !== null) embedHost.setVisible(false);
      } catch {
        /* 寄宿不可用 */
      }
      if (win !== null) rememberWindowBounds(win);
      win.hide();
      hintTrayOnce();
      return;
    }
    if (win !== null) rememberWindowBounds(win);
    detachAllEmbeds();
  });
  // 托盘偏好：冷启动要用缓存值（渲染层还没跑，推不了权威值）
  const prefs = readPrefs();
  closeToTray = prefs.closeToTray !== false;
  trayHintShown = prefs.trayHintShown === true;
  if (closeToTray) createTray();

  // 渲染进程崩溃兜底（第 33 轮 M9）：reason/exitCode 落 userData/renderer-crash.log，
  // 静默不弹窗（诊断走日志）；载入前挂上，崩溃后不自动重载（避免错误循环）
  win.webContents.on('render-process-gone', (_event, details) => {
    try {
      const line = `${new Date().toISOString()} reason=${details.reason} exitCode=${details.exitCode}
`;
      require('node:fs').appendFileSync(path.join(app.getPath('userData'), 'renderer-crash.log'), line);
    } catch {
      /* 落盘失败不抛 */
    }
  });
  win.on('closed', () => {
    win = null;
  });
  // 寄宿窗口的矩形必须跟着宿主走：窗口拖动/缩放/最大化/全屏/跨屏 DPI 变化时 ResizeObserver 不 fire，
  // 只有这里能兜住。最小化/还原时重新推导可见性（推导函数在 embed-host 里，绝不在外面散写 ShowWindow）。
  for (const ev of [
    'resize',
    'move',
    'maximize',
    'unmaximize',
    'restore',
    'enter-full-screen',
    'leave-full-screen',
  ]) {
    win.on(ev, syncEmbedRect);
  }
  win.on('minimize', () => {
    if (embedHost !== null) embedHost.refresh();
  });
  win.on('restore', () => {
    if (embedHost !== null) embedHost.refresh();
    syncEmbedRect();
  });
  getScreen().on('display-metrics-changed', () => {
    syncEmbedRect();
    if (embedHost !== null) embedHost.refresh();
  });
  // FR-16.10 / T-141：孤儿容器救援——宿主被硬杀后按档案还原被嵌窗口（清档案）。
  // 放窗口创建后跑一次（embed-host 已初始化）；档案 hwnd 校验指纹防复用误伤。
  try {
    const archived = readRescue();
    if (archived !== null && embedHost !== null) {
      const r = embedHost.rescueOrphan(archived);
      clearRescue();
      if (r.ok === true) {
        process.stdout.write('[ttfolio-electron] orphan embed rescue succeeded\n');
        if (win !== null && !win.isDestroyed()) {
          win.webContents.send('tt:embed-host-changed', { event: 'orphan-rescued' });
        }
      } else {
        process.stdout.write(`[ttfolio-electron] orphan rescue skipped: ${r.reason}
`);
      }
    }
  } catch (err) {
    process.stdout
      .write(`[ttfolio-electron] orphan rescue failed: ${err && err.message ? err.message : String(err)}
`);
  }
  process.stdout.write(`[ttfolio-electron] server ready on 127.0.0.1:${appPort}, loading window\n`);
  await win.loadURL(`http://127.0.0.1:${appPort}/`);
  // 提权重启回来的那次：自动把嵌入面板打开，让用户接着接管（不用再自己找按钮）。
  // 渲染层订阅是 React 挂载后才建好的，单次发送容易丢——加载完成时发一次、2 秒后再补一次
  // （重复打开面板是幂等的）。
  if (ELEVATED_RETRY) {
    const ping = () => {
      if (win !== null && !win.isDestroyed()) win.webContents.send('tt:embed-retry');
    };
    win.webContents.once('did-finish-load', ping);
    setTimeout(ping, 2000);
  }
}

// ---- 窗口状态记忆（第 33 轮 M8）：尺寸/位置/最大化存 userData/window-state.json
// （userData 已随 TTFOLIO_DATA_DIR 隔离，main.cjs 顶部）。恢复前做上屏校验：
// bounds 必须与任一显示器工作区有交集，否则回落默认并居中——防外接屏拔除后
// 窗口恢复到不存在的坐标（经典坑）。----

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

const WINDOW_MIN = { width: 960, height: 600 };

function loadWindowState(fallback) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const raw = require('node:fs').readFileSync(windowStateFile(), 'utf8');
    const s = JSON.parse(raw);
    if (typeof s !== 'object' || s === null || typeof s.width !== 'number' || typeof s.height !== 'number') {
      return { ...fallback };
    }
    const width = Math.max(WINDOW_MIN.width, Math.floor(s.width));
    const height = Math.max(WINDOW_MIN.height, Math.floor(s.height));
    const x = Number.isFinite(s.x) ? Math.floor(s.x) : undefined;
    const y = Number.isFinite(s.y) ? Math.floor(s.y) : undefined;
    // 上屏校验：无坐标或坐标不在任何显示器工作区内 → 居中
    const { screen } = require('electron');
    const onScreen =
      x === undefined ||
      y === undefined ||
      screen.getAllDisplays().some((d) => {
        const a = d.workArea;
        return x < a.x + a.width && x + width > a.x && y < a.y + a.height && y + height > a.y;
      });
    if (!onScreen) return { ...fallback, center: true };
    return { width, height, x, y, maximized: s.maximized === true };
  } catch {
    return { ...fallback };
  }
}

function withRememberedBounds(state) {
  const opts = {
    width: state.width,
    height: state.height,
    autoHideMenuBar: true,
    // 第 89 轮（用户点名顶栏观感，参照 PS/Apipost）：隐藏系统标题栏，应用顶栏升格为
    // 标题栏——titleBarOverlay 让原生 ─□× 画在顶栏行内（height 与 App.tsx 顶栏 44 对齐，
    // 改一处必须同步另一处）。默认色与 VARS_LIGHT 的 tt-titlebar-bg/fg 一致；非浅色主题
    // 首帧短暂同色误差由渲染层主题解析后经 tt:theme-changed 校正（KNOWN-GAPS 功能级 #11）。
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#f6f8fa', symbolColor: '#1f2328', height: 44 },
    // 白屏治理：初始隐藏，ready-to-show（首帧就绪）再显示（boot 里有 8s 兜底）
    show: false,
    title: 'TT项目管理工作台',
    // 窗口/任务栏图标（T-150）：打包后 exe 自带 ico，这里覆盖开发模式与 Linux；
    // electron/** 在 asar 内，nativeImage 读 asar 内的 ico 没问题。
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  };
  if (state.x !== undefined && state.y !== undefined) {
    opts.x = state.x;
    opts.y = state.y;
  } else {
    opts.center = true;
  }
  return opts;
}

function rememberWindowBounds(win) {
  try {
    // 最大化时存还原后的尺寸（getNormalBounds），下次先还原尺寸再最大化
    const b = win.getNormalBounds();
    const payload = { width: b.width, height: b.height, x: b.x, y: b.y, maximized: win.isMaximized() };
    require('node:fs').writeFileSync(windowStateFile(), JSON.stringify(payload));
  } catch {
    /* 状态保存失败不阻断退出 */
  }
}

/**
 * 集成终端（FR-14.2 / T-104）：node-pty 伪终端跑在主进程，渲染层只经 preload 桥
 * 收发数据（contextIsolation + sandbox 不变）。约束：
 *  - 只允许白名单 shell（pwsh / Windows PowerShell / cmd），cwd 必须是存在的绝对目录；
 *  - 不自动执行任何命令；输入不落日志；终端进程不跨重启存活（重启后如实为空）；
 *  - node-pty 加载失败（缺原生模块）只让面板显示「不可用」，绝不影响应用启动。
 */
let nodePty = null;
let nodePtyError = null;
try {
  nodePty = require('node-pty');
} catch (err) {
  nodePtyError = err && err.message ? err.message : String(err);
}

const terminals = new Map(); // id -> { pty, ownerId }

function detectShells() {
  const list = [];
  try {
    const { execFileSync } = require('node:child_process');
    execFileSync('where', ['pwsh'], { windowsHide: true, stdio: 'ignore' });
    list.push({ id: 'pwsh', label: 'PowerShell 7 (pwsh)' });
  } catch {
    /* 未安装 pwsh */
  }
  const sysRoot = process.env['SystemRoot'] || 'C:\\Windows';
  const psPath = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (fs.existsSync(psPath)) list.push({ id: 'powershell', label: 'Windows PowerShell' });
  list.push({ id: 'cmd', label: '命令提示符 (cmd)' });
  return list;
}

function shellPathOf(id) {
  if (id === 'pwsh') return 'pwsh';
  if (id === 'powershell') {
    const sysRoot = process.env['SystemRoot'] || 'C:\\Windows';
    return path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  }
  return process.env['ComSpec'] || 'cmd.exe';
}

/**
 * 复制图片到系统剪贴板（0.7.9）：渲染层的 Web Clipboard API 对"图片"支持不稳定
 * （Chromium 里常见 NotAllowedError），桌面版必须走主进程 clipboard。
 * 只接受绝对路径 + 图片扩展名 + 常规文件（与 tt:thumb-decode 同款入参校验），
 * 不提供"任意路径读文件"的通道。返回 true/false，异常一律 false。
 */
ipcMain.handle('tt:copy-image', async (_event, absPath) => {
  try {
    if (typeof absPath !== 'string' || absPath.includes('\u0000') || !path.isAbsolute(absPath)) {
      return false;
    }
    if (!THUMB_IMAGE_EXT.has(path.extname(absPath).toLowerCase())) return false;
    const st = fs.statSync(absPath);
    if (!st.isFile() || st.size === 0 || st.size > 80 * 1024 * 1024) return false;
    const img = nativeImage.createFromPath(absPath);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('tt:term-shells', async () => ({
  available: nodePty !== null,
  error: nodePtyError,
  shells: detectShells(),
  home: require('node:os').homedir(),
  defaultShell: detectShells().some((s) => s.id === 'pwsh') ? 'pwsh' : 'powershell',
}));

ipcMain.handle('tt:term-create', async (event, opts) => {
  if (nodePty === null) return { ok: false, error: nodePtyError ?? 'node-pty 不可用' };
  const shellId = opts && typeof opts.shell === 'string' ? opts.shell : 'powershell';
  const allowed = new Set(['pwsh', 'powershell', 'cmd']);
  if (!allowed.has(shellId)) return { ok: false, error: '不支持的 shell' };
  const cwd = opts && typeof opts.cwd === 'string' ? opts.cwd : '';
  if (cwd === '' || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) {
    return { ok: false, error: '起始目录不存在' };
  }
  try {
    const id = crypto.randomUUID();
    const file = shellPathOf(shellId);
    const args = shellId === 'cmd' ? [] : ['-NoLogo'];
    const ptyProc = nodePty.spawn(file, args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd,
      env: { ...process.env, TERM: 'xterm-256color' },
      useConpty: true,
    });
    const ownerId = event.sender.id;
    terminals.set(id, { pty: ptyProc, ownerId });
    ptyProc.onData((data) => {
      if (!event.sender.isDestroyed()) event.sender.send('tt:term-data', id, data);
    });
    ptyProc.onExit(({ exitCode }) => {
      terminals.delete(id);
      if (!event.sender.isDestroyed()) event.sender.send('tt:term-exit', id, exitCode);
    });
    return { ok: true, id, shell: shellId, title: shellId === 'cmd' ? 'cmd' : 'PowerShell' };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.on('tt:term-write', (event, id, data) => {
  const t = terminals.get(String(id));
  if (t === undefined || t.ownerId !== event.sender.id) return;
  if (typeof data !== 'string' || data.length > 100_000) return;
  try {
    t.pty.write(data);
  } catch {
    /* 进程已退出 */
  }
});

ipcMain.on('tt:term-resize', (event, id, cols, rows) => {
  const t = terminals.get(String(id));
  if (t === undefined || t.ownerId !== event.sender.id) return;
  const c = Math.max(2, Math.min(500, Math.round(Number(cols) || 80)));
  const r = Math.max(1, Math.min(300, Math.round(Number(rows) || 24)));
  try {
    t.pty.resize(c, r);
  } catch {
    /* 忽略 */
  }
});

ipcMain.on('tt:term-kill', (event, id) => {
  const t = terminals.get(String(id));
  if (t === undefined || t.ownerId !== event.sender.id) return;
  try {
    t.pty.kill();
  } catch {
    /* 已退出 */
  }
  terminals.delete(String(id));
});

function killAllTerminals() {
  for (const { pty: p } of terminals.values()) {
    try {
      p.kill();
    } catch {
      /* 忽略 */
    }
  }
  terminals.clear();
}

// before-quit 只作兜底（真正可靠的还原点是 win.on('close')，见设计 P0-3）：
// 两条路径都会触发，所以 detachAllEmbeds 与 killAllTerminals 都必须幂等。
app.on('before-quit', (event) => {
  // 托盘菜单点「退出」时 isQuitting 已经置位；系统关机/任务管理器结束进程可能走这里，
  // 补一次标记，确保 close 处理器不再把"退出"误判成"隐藏"。
  void event;
  isQuitting = true;
  destroyTray();
  killAllTerminals();
  detachAllEmbeds();
});

/**
 * 窗口嵌入（FR-14.3 / T-102，T0 只读监控）：枚举可见顶层窗口供选择器使用，
 * 返回小尺寸缩略图帮助辨认。捕获在渲染层经 getUserMedia（桌面源）进行——
 * 只读展示，不注入输入、不落盘；T1 交互嵌入（SetParent）本版不提供。
 */
ipcMain.handle('tt:embed-windows', async () => {
  try {
    const { desktopCapturer } = require('electron');
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 160, height: 90 },
      fetchWindowIcons: false,
    });
    const ownTitle = win && !win.isDestroyed() ? win.getTitle() : '';
    return {
      ok: true,
      error: null,
      windows: sources
        // 排除自身窗口（嵌入自己会形成无限镜像）
        .filter((s) => s.name !== ownTitle && s.name !== 'TT项目管理工作台')
        .map((s) => ({
          id: s.id,
          name: s.name || '（无标题窗口）',
          thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : '',
        })),
    };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err), windows: [] };
  }
});

/**
 * 窗口寄宿（T-131 / FR-14.3 T1）：把选中的窗口真嵌进面板，可操作。
 * 与上面的只读监控并列（决策 4）：mirror 不删，是 attach 失败/失效的统一降级终点。
 * 状态零持久化（决策 3）：重启后回到监控模式，不记忆上次寄宿的窗口。
 */
function embedUnavailable() {
  return {
    ok: false,
    code: 'unavailable',
    error: `窗口寄宿组件不可用：${embedHostError ?? '未知原因'}`,
  };
}

ipcMain.handle('tt:embed-host-attach', async (_event, sourceId, rect) => {
  if (embedHost === null) return embedUnavailable();
  if (win === null || win.isDestroyed()) return { ok: false, code: 'host', error: '宿主窗口不可用' };
  const dip = sanitizeDipRect(rect);
  if (dip === null) return { ok: false, code: 'rect', error: '面板尺寸无效（可能尚未布局）' };
  const px = embedRectToPx(dip);
  if (px === null) return { ok: false, code: 'rect', error: '无法换算面板坐标' };
  try {
    const handle = win.getNativeWindowHandle().readBigUInt64LE(0);
    embedRectDip = dip;
    const r = embedHost.attach(Number(handle), String(sourceId), px);
    if (r.ok === true) {
      lastEmbedSourceId = String(sourceId);
      const fp = embedHost.sessionFingerprint();
      if (fp !== null && fp.processPath !== '') writeEmbedSession(fp);
      const rescue = embedHost.captureRescue();
      if (rescue !== null) writeRescue(rescue);
    } else embedRectDip = null;
    return r;
  } catch (err) {
    embedRectDip = null;
    return { ok: false, code: 'exception', error: err && err.message ? err.message : String(err) };
  }
});

// poster 静帧：渲染层在 attach 之前调（此时目标还是顶层窗口，抓得到；attach 之后就抓不到了）
// FR-16.6 / T-137：会话指纹读取 + 指纹重匹配（EnumWindows 枚举，唯一命中才给 sourceId）
ipcMain.handle('tt:embed-session', async () => {
  return ok(readEmbedSession());
});
ipcMain.handle('tt:embed-find-by-fingerprint', async (_event, body) => {
  if (embedHost === null) return embedUnavailable();
  const fp = body ?? {};
  if (typeof fp.processPath !== 'string' || typeof fp.className !== 'string') {
    return { ok: false, code: 'bad_request', error: '指纹不完整' };
  }
  const hits = embedHost.findByFingerprint(fp.processPath, fp.className);
  if (hits.length === 1) {
    return { ok: true, sourceId: `window:${hits[0]}:0`, hwnd: hits[0] };
  }
  if (hits.length === 0) return { ok: false, code: 'not_found', error: '未找到上次寄宿的窗口' };
  return { ok: false, code: 'ambiguous', error: '多个同名实例，无法确定要接管哪一个' };
});
ipcMain.handle('tt:embed-host-snapshot', async (_event, sourceId, rect) => {
  const dip = sanitizeDipRect(rect);
  if (dip === null) return { ok: false, dataUrl: null };
  const dataUrl = await captureWindowFrame(String(sourceId), dip);
  return { ok: dataUrl !== null, dataUrl };
});

/**
 * 以管理员身份重启（默认不启用，只在「管理员窗口接管失败」时由用户显式点按钮触发）。
 * 走 ShellExecuteExW(runas)：UAC 弹一次；用户点了"否"就原样返回、什么都不做。
 * 成功拉起新实例后本实例退出（新实例带 --ttfolio-embed-retry，会跳过单实例锁并自动开面板）。
 */
ipcMain.handle('tt:embed-relaunch-admin', async () => {
  if (embedHost === null) return { ok: false, error: '窗口寄宿组件不可用' };
  if (embedHost.isSelfElevated() === true) return { ok: false, error: 'ttFolio 已经是管理员权限' };
  const params = process.defaultApp ? `"${app.getAppPath()}" --ttfolio-embed-retry` : '--ttfolio-embed-retry';
  const r = embedHost.relaunchElevated(params);
  if (r.ok === true) {
    // 给 UAC/新进程一点启动时间再退出，避免新实例还没拿到锁就被旧的挡住
    setTimeout(() => app.quit(), 400);
  }
  return r;
});

ipcMain.handle('tt:embed-host-detach', async () => {
  clearEmbedSession();
  embedRectDip = null;
  if (embedHost === null) return { ok: true, detached: false };
  try {
    return embedHost.detach();
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.on('tt:embed-host-resize', (_event, rect) => {
  if (embedHost === null) return;
  const dip = sanitizeDipRect(rect);
  if (dip === null) return;
  embedRectDip = dip;
  const px = embedRectToPx(dip);
  if (px !== null) embedHost.resize(px);
});

/**
 * 托盘开关（T-152）：渲染层读到服务端设置后推过来；这里只做"更新 + 落盘 + 建/毁托盘"。
 * 幂等：值没变就直接返回，避免每次设置页刷新都重建托盘图标。
 */
ipcMain.on('tt:set-close-to-tray', (_event, value) => {
  const next = value === true;
  if (next === closeToTray) return;
  closeToTray = next;
  writePrefs({ closeToTray: next });
  if (next) createTray();
  else destroyTray();
});

ipcMain.on('tt:embed-host-set-visible', (_event, visible) => {
  if (embedHost === null) return;
  embedHost.setVisible(visible === true);
});

app.on('second-instance', () => {
  // 托盘模式下窗口可能是 hidden：必须 show()，否则用户双击图标毫无反应
  showMainWindow();
});
app
  .whenReady()
  .then(boot)
  .catch((err) => {
    try {
      fs.writeFileSync(
        path.join(process.cwd(), 'boot-crash.log'),
        'BOOT FAIL: ' + String(err && err.stack ? err.stack : err),
      );
    } catch {
      /* ignore */
    }
    dialog.showErrorBox('TT项目管理工作台启动失败', String(err && err.stack ? err.stack : err));
    app.quit();
  });
app.on('window-all-closed', () => {
  // 托盘模式下窗口只是 hide，不会走到这里；真到这一步说明窗口被销毁了，
  // 若不是"正在退出"就退出进程，避免留下无窗口的后台僵尸。
  if (!closeToTray || isQuitting) app.quit();
});
