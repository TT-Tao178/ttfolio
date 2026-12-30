/**
 * 桌面版右键菜单（Electron 默认不提供浏览器自带的右键菜单）。
 *
 * 背景（用户反馈）：Markdown 阅读区、只读源码查看区右键没有菜单，无法复制选中文本，
 * 编辑区也无法剪切 / 粘贴。这里接管 webContents 的 context-menu 事件，按上下文
 * （可编辑 / 有无选区 / 图片 / 链接）构建原生菜单。
 *
 * 与页面内自定义菜单的关系：文件树、侧栏、项目卡片等右键菜单在 renderer 里调了
 * event.preventDefault()；Electron 44 实测页面 preventDefault 后主进程不会再收到
 * context-menu 事件，因此不会出现两套菜单叠加。
 */
const { Menu, clipboard, shell } = require('electron');

/** 外链打开前的协议校验：只放行 http / https / mailto，避免 shell.openExternal 被危险 scheme 滥用。 */
function isSafeExternalUrl(raw) {
  try {
    const u = new URL(String(raw));
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * 构建右键菜单模板（纯函数 + 动作注入，便于单测与后续扩展）。
 * @param {object} params webContents 'context-menu' 事件参数
 * @param {{ cut: () => void, copy: () => void, paste: () => void, selectAll: () => void,
 *   copyImage: () => void, copyText: (text: string) => void, openExternal: (url: string) => void }} actions
 * @returns {Array<Record<string, unknown>>} Menu.buildFromTemplate 可用的模板
 */
function buildContextMenuTemplate(params, actions) {
  const p = params ?? {};
  const selection = typeof p.selectionText === 'string' ? p.selectionText : '';
  const hasSelection = selection.length > 0;
  const linkURL = typeof p.linkURL === 'string' ? p.linkURL : '';
  const template = [];

  if (p.isEditable === true) {
    template.push(
      { label: '剪切', enabled: hasSelection, click: () => actions.cut() },
      { label: '复制', enabled: hasSelection, click: () => actions.copy() },
      { label: '粘贴', click: () => actions.paste() },
      { type: 'separator' },
      { label: '全选', click: () => actions.selectAll() },
    );
  } else if (p.mediaType === 'image') {
    template.push({ label: '复制图片', click: () => actions.copyImage() });
  } else {
    template.push(
      { label: '复制', enabled: hasSelection, click: () => actions.copy() },
      { label: '全选', click: () => actions.selectAll() },
    );
  }

  if (linkURL !== '') {
    template.push({ type: 'separator' });
    if (isSafeExternalUrl(linkURL)) {
      template.push({ label: '打开链接', click: () => actions.openExternal(linkURL) });
    }
    template.push({ label: '复制链接地址', click: () => actions.copyText(linkURL) });
  }

  return template;
}

/**
 * 给主窗口挂上右键菜单。
 * @param {import('electron').BrowserWindow} win
 */
function attachContextMenu(win) {
  win.webContents.on('context-menu', (_event, params) => {
    const wc = win.webContents;
    const actions = {
      cut: () => wc.cut(),
      copy: () => wc.copy(),
      paste: () => wc.paste(),
      selectAll: () => wc.selectAll(),
      copyImage: () => wc.copyImageAt(Math.round(params.x), Math.round(params.y)),
      copyText: (text) => {
        // Electron 44 起 clipboard.writeText 返回 Promise；吞掉拒绝，避免未处理异常打断菜单
        void Promise.resolve(clipboard.writeText(text)).catch(() => {});
      },
      openExternal: (url) => {
        if (!isSafeExternalUrl(url)) return;
        void shell.openExternal(url).catch(() => {
          /* 打不开外部程序不阻断右键操作 */
        });
      },
    };
    const template = buildContextMenuTemplate(params, actions);
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}

module.exports = { attachContextMenu, buildContextMenuTemplate, isSafeExternalUrl };
