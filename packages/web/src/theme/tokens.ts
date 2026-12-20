/** AntD Design Token 主题（C-50/C-51）：唯一的色值定义处，默认浅色。 */
import { theme as antdTheme, type ThemeConfig } from 'antd';
import waRead from '../assets/nainai/read.webp';
import waBlink from '../assets/nainai/blink.webp';
import waStand from '../assets/nainai/stand.webp';
import waEgg from '../assets/nainai/egg.webp';
import waDoze from '../assets/nainai/doze.webp';
import waNote from '../assets/nainai/note.webp';
import waAdultSide from '../assets/nainai/adult_side.webp';
import waAdultWork from '../assets/nainai/adult_work.webp';
import waAdultSleep from '../assets/nainai/adult_sleep.webp';
import waAdultSanta from '../assets/nainai/adult_santa.webp';

export { THEME_OPTIONS, isThemeMode, type ThemeOption } from './themes';

/** 用户可选主题（settings.theme 持久值）；system 跟随操作系统在浅/深间解析。
 *  清单与中文名见 themes.ts 的 THEME_OPTIONS（下拉/设置/命令共用）。 */
export type ThemeMode =
  'light' | 'dark' | 'oled' | 'cyberpunk' | 'sketch' | 'glass' | 'nainai' | 'nainai-dark' | 'system';

/** 解析后的实际主题：oled/cyberpunk 按深色系渲染（独立变量表+特效），sketch 为纸感浅色，
 *  glass 为流光玻璃浅色（渐变底+半透明卡片+backdrop blur），nainai 为奶蛙主题手绘浅色，
 *  nainai-dark 为奶蛙主题夜间（深棕底 + 压暗的柠檬黄）。 */
export type ResolvedTheme =
  'light' | 'dark' | 'oled' | 'cyberpunk' | 'sketch' | 'glass' | 'nainai' | 'nainai-dark';

/** 解析后的主题是否属于深色系（决定 data-tt-dark、原生标题栏、编辑器深浅与标题栏窗控色）。 */
export function isDarkTheme(resolved: ResolvedTheme): boolean {
  return resolved === 'dark' || resolved === 'oled' || resolved === 'cyberpunk' || resolved === 'nainai-dark';
}

export const GITHUB_LANG_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  Astro: '#ff5a03',
  Python: '#3572A5',
  Jupyter: '#DA5B0B',
  Java: '#b07219',
  JSP: '#2A6277',
  Kotlin: '#A97BFF',
  Go: '#00ADD8',
  Rust: '#dea584',
  'C#': '#178600',
  C: '#555555',
  'C++': '#f34b7d',
  'Objective-C': '#438eff',
  'Objective-C++': '#6866fb',
  Razor: '#512be4',
  PHP: '#4F5D95',
  Ruby: '#701516',
  Swift: '#F05138',
  Dart: '#00B4AB',
  Scala: '#c22d40',
  Groovy: '#4298b8',
  Gradle: '#02303a',
  Lua: '#000080',
  Perl: '#0298c3',
  R: '#198CE7',
  Erlang: '#B83983',
  Elixir: '#6e4a7e',
  Haskell: '#5e5086',
  OCaml: '#3be133',
  'F#': '#b845fc',
  'Visual Basic .NET': '#945db7',
  Clojure: '#db5855',
  Pascal: '#b0ce4e',
  D: '#ba595e',
  Zig: '#ec915c',
  Nim: '#ffc200',
  Crystal: '#000100',
  Solidity: '#AA6746',
  Julia: '#a270ba',
  Racket: '#3c5caa',
  CoffeeScript: '#244776',
  Assembly: '#6E4C13',
  Tcl: '#e4cc98',
  'Vim Script': '#199f4b',
  'Emacs Lisp': '#c065db',
  Scheme: '#1e4aec',
  Nix: '#7e7eff',
  Bicep: '#519aba',
  Prisma: '#5a67d8',
  HTML: '#e34c26',
  EJS: '#a91e50',
  Handlebars: '#f7931e',
  Pug: '#a86454',
  WXML: '#50b4e8',
  WXSS: '#2f7cf6',
  CSS: '#563d7c',
  SCSS: '#c6538c',
  Sass: '#c6538c',
  Less: '#1d365d',
  Stylus: '#ff6347',
  Markdown: '#083fa1',
  MDX: '#fcb32c',
  reStructuredText: '#141414',
  JSON: '#292929',
  YAML: '#cb171e',
  TOML: '#9c4221',
  INI: '#d1dbe0',
  XML: '#0060ac',
  SVG: '#ffb13b',
  SQL: '#e38c00',
  CSV: '#237346',
  Shell: '#89e051',
  PowerShell: '#012456',
  Batch: '#C1F12E',
  Dockerfile: '#384d54',
  CMake: '#DA3434',
  Makefile: '#427819',
  GraphQL: '#e10098',
  'Protocol Buffers': '#6866CB',
  HCL: '#844FBA',
  Diff: '#88DE28',
  Fortran: '#4d41b1',
  COBOL: '#005ca5',
  DotEnv: '#ecd53f',
  Other: '#8b949e',
};

/**
 * CSS 变量本体（hex 只活在本文件，见 C-50 / 机械检查 M10）。
 * 为什么要走变量：SEMANTIC 被 15 个文件直接 import 成常量，若改成 hook/多套常量，
 * 每个引用点都要改（连带面大、易漏）；改为 var(--tt-*) 后，组件代码一行都不用动，
 * 只由 SettingsProvider 在根元素上切换 `html[data-tt-dark]` 即可整体换肤。
 */
/**
 * 默认浅色主题（v2，用户反馈"配色不好看"后按同类产品重设计，主色蓝保留）：
 * 灰阶骨架取 GitHub Primer 浅色主题（canvas-inset #f6f8fa / border-default #d0d7de /
 * fg 三级 #1f2328·#57606a·#8b949e），语义三色取 Primer success/attention/error
 * （#1a7f37 / #9a6700 / #cf222e，比 AntD 原色压暗一档，浅底小面积更稳）。
 * 与旧版的关键差异：全部灰阶带冷蓝色温（纯中性灰显脏）、发丝线与重边框分层
 * （卡片是浮在底上的，不是被框住的）、选中底/边与新灰阶同色温（不再断裂）。
 */
const VARS_LIGHT: Record<string, string> = {
  'tt-primary': '#1677ff',
  'tt-primary-bg': '#e9f1ff',
  'tt-primary-border': '#a5c8ff',
  'tt-success': '#1a7f37',
  'tt-warning': '#9a6700',
  'tt-error': '#cf222e',
  'tt-layout-bg': '#f6f8fa',
  'tt-container-bg': '#ffffff',
  'tt-split': '#e7ecf0',
  'tt-border': '#d0d7de',
  'tt-text': '#1f2328',
  'tt-text-2': '#57606a',
  'tt-text-3': '#8b949e',
  // titleBarOverlay 窗控区配色（第 89 轮）：OS 窗控限实色 hex，随主题上报主进程
  'tt-titlebar-bg': '#f6f8fa',
  'tt-titlebar-fg': '#1f2328',
};

const VARS_DARK: Record<string, string> = {
  'tt-primary': '#1668dc',
  'tt-primary-bg': '#111a2c',
  'tt-primary-border': '#15325b',
  'tt-success': '#49aa19',
  'tt-warning': '#d89614',
  'tt-error': '#dc4446',
  'tt-layout-bg': '#141414',
  'tt-container-bg': '#1f1f1f',
  'tt-split': '#303030',
  'tt-border': '#424242',
  'tt-text': 'rgba(255,255,255,.85)',
  'tt-text-2': 'rgba(255,255,255,.65)',
  'tt-text-3': 'rgba(255,255,255,.45)',
  'tt-titlebar-bg': '#141414',
  'tt-titlebar-fg': '#d4d4d4',
};

/**
 * 电红色发光主题（第 34 轮，用户命名）：OLED 纯黑底 + 电光红主色。
 * 布局底压到 #000000（OLED 面板真黑、省电），容器只留一丝层次；
 * 主色用电光红，深浅适配借用 GitHub Dark 语法色系（黑底可读性已验证）。
 */
const VARS_OLED: Record<string, string> = {
  'tt-primary': '#ff3b47',
  'tt-primary-bg': '#221114',
  'tt-primary-border': '#572028',
  'tt-success': '#3fb950',
  'tt-warning': '#d29922',
  'tt-error': '#f85149',
  'tt-layout-bg': '#000000',
  'tt-container-bg': '#0b0b0d',
  'tt-split': '#1c1c20',
  'tt-border': '#2b2b31',
  'tt-text': 'rgba(255,255,255,.88)',
  'tt-text-2': 'rgba(255,255,255,.62)',
  'tt-text-3': 'rgba(255,255,255,.42)',
  'tt-titlebar-bg': '#000000',
  'tt-titlebar-fg': '#d4d4d4',
};

/**
 * 赛博朋克主题（第 36 轮，用户点名）：夜城蓝黑底 + 霓虹青主色 + 品红警示，
 * 控件带青色霓虹光晕。与电红主题（纯黑+红光）刻意区分色系与明度层次。
 */
const VARS_CYBERPUNK: Record<string, string> = {
  'tt-primary': '#00f0ff',
  'tt-primary-bg': '#0d2126',
  'tt-primary-border': '#155e6b',
  'tt-success': '#00d26a',
  'tt-warning': '#ffe14d',
  'tt-error': '#ff2a6d',
  'tt-layout-bg': '#0a0a12',
  'tt-container-bg': '#12121e',
  'tt-split': '#23233a',
  'tt-border': '#34345a',
  'tt-text': 'rgba(235,242,255,.9)',
  'tt-text-2': 'rgba(215,226,255,.62)',
  'tt-text-3': 'rgba(195,208,240,.42)',
  'tt-titlebar-bg': '#0a0a12',
  'tt-titlebar-fg': '#cfd6ff',
};

/**
 * 极简手绘主题（第 36 轮，用户点名）：米纸白底 + 炭铅笔主色 + 灰调功能色，
 * 形状层叠手绘不等圆角与纸面硬阴影（见 themeVarsCss 的 sketch 规则段），
 * 整体是"铅笔在纸上"的浅色观感。
 */
const VARS_SKETCH: Record<string, string> = {
  'tt-primary': '#44403a',
  'tt-primary-bg': '#f0ebe0',
  'tt-primary-border': '#d0c7b4',
  'tt-success': '#5a7d4a',
  'tt-warning': '#b08d3f',
  'tt-error': '#b0563f',
  'tt-layout-bg': '#faf7f2',
  'tt-container-bg': '#fffdf9',
  'tt-split': '#e8e2d6',
  'tt-border': '#c9c0ae',
  'tt-text': 'rgba(45,42,37,.92)',
  'tt-text-2': 'rgba(45,42,37,.62)',
  'tt-text-3': 'rgba(45,42,37,.42)',
  'tt-titlebar-bg': '#faf7f2',
  'tt-titlebar-fg': '#2d2a25',
};

/**
 * 流光玻璃主题（用户点名，参考图：柔和紫粉蓝渐变底 + 半透明白玻璃卡）：
 * v2（用户反馈"背景太淡、玻璃后面没东西可透、卡片是白底方框"）重做环境光——
 * 渐变底叠加三个高饱和径向光斑（紫/粉/青，"环境光"），玻璃卡透明度降档 + blur 加强，
 * 让光斑真实透过玻璃；厚圆角 + 顶部内高光 + 细描边给面板质感。
 * 深浅归属：浅色系（colorScheme=light、标题栏 light）。
 */
const VARS_GLASS: Record<string, string> = {
  'tt-primary': '#7c5cff',
  'tt-primary-bg': 'rgba(124,92,255,.14)',
  'tt-primary-border': 'rgba(124,92,255,.35)',
  'tt-success': '#18a058',
  'tt-warning': '#d4880f',
  'tt-error': '#e5484d',
  // layout-bg 是渐变的兜底纯色（供 antd colorBgLayout 与 JS 兜底；渐变本体在 CSS 规则）
  'tt-layout-bg': '#e9edfb',
  // 半透明白玻璃卡：作用于所有 SEMANTIC.containerBg 引用点（侧栏/顶栏/详情/终端等自绘容器）。
  // v2 降档到 .42——更透，环境光斑能透过玻璃
  'tt-container-bg': 'rgba(255,255,255,.42)',
  'tt-split': 'rgba(255,255,255,.6)',
  'tt-border': 'rgba(255,255,255,.85)',
  'tt-text': 'rgba(28,27,34,.92)',
  'tt-text-2': 'rgba(28,27,34,.64)',
  'tt-text-3': 'rgba(28,27,34,.44)',
  // glass 的窗控区是渐变底的近似实色（OS 窗控不支持透明，KNOWN-GAPS #11）
  'tt-titlebar-bg': '#e7eafa',
  'tt-titlebar-fg': '#1c1b22',
};

/**
 * 奶蛙主题（手绘版 · 浅色）：柠檬黄主色 #FFEF4A + 棕黑系描边文字，吸收「极简手绘」手法——
 * 歪圆角、铅笔线细描边、错位硬投影、方格手账纸底、荧光笔标题。颜色只在这里定义，
 * 形状/手绘规则与奶蛙贴图见 base.css 的 `html[data-tt-nainai="1"]` 段。
 * 除 tt-* 语义令牌外，其余 `nn-*` 为奶蛙专用令牌（手绘描边/投影/贴纸/终端/纸底等）。
 */
const VARS_NAINAI: Record<string, string> = {
  'tt-primary': '#FFEF4A',
  'tt-primary-bg': '#FFF6B0',
  'tt-primary-border': '#BC7630',
  'tt-success': '#366817',
  'tt-warning': '#B4701E',
  'tt-error': '#C9432F',
  'tt-layout-bg': '#FFF6D8',
  'tt-container-bg': '#FFFDF6',
  'tt-split': '#EBD9A6',
  'tt-border': '#BC7630',
  'tt-text': '#4A2C14',
  'tt-text-2': 'rgba(74,44,20,.78)',
  'tt-text-3': 'rgba(74,44,20,.58)',
  // 窗控区（Electron titleBarOverlay）取顶栏渐变底端色，与顶栏行拼在一起不露色差
  'tt-titlebar-bg': '#FFFAE0',
  'tt-titlebar-fg': '#4A2C14',
  'tt-fill': '#FFF2C1',
  'nn-yellow-bright': '#FFF766',
  'nn-belly': '#FFF2C1',
  'nn-belly-2': '#FFF6C2',
  'nn-pencil': '#9A5A1E',
  'nn-ink': '#4A2C14',
  'nn-link': '#B45309',
  'nn-menu-fg': '#5E3D1E',
  'nn-menu-ic': '#B0742E',
  'nn-menu-hover-ic': '#8A5524',
  'nn-card-head': '#FFF6CC',
  'nn-code-bg': '#FFFCF0',
  'nn-hard': 'rgba(188,118,48,.38)',
  'nn-pencil-shadow': 'rgba(74,44,20,.26)',
  'nn-btn-shadow': 'rgba(150,86,30,.42)',
  'nn-pop-shadow': 'rgba(150,92,28,.14)',
  'nn-modal-shadow': 'rgba(150,92,28,.18)',
  'nn-mascot-shadow': 'rgba(120,96,60,.26)',
  'nn-dot': 'rgba(188,118,48,.075)',
  'nn-glow': 'rgba(255,236,90,.46)',
  'nn-rail-bg': '#FFF9E2',
  'nn-rail-fg': '#6B4520',
  'nn-topbar-bg': 'linear-gradient(180deg,#FFFEF8 0%,#FFFAE0 100%)',
  'nn-pathbar-bg': 'linear-gradient(180deg,#FFFAE0 0%,#FFF4BF 100%)',
  'nn-statusbar-bg': '#FFFAE0',
  'nn-kpi-bg': 'linear-gradient(180deg,#FFFBE0 0%,#FFFDF6 70%)',
  'nn-kpi-title': '#8A5A24',
  'nn-highlight':
    'linear-gradient(180deg,transparent 56%,rgba(255,239,74,.9) 56%,rgba(255,239,74,.9) 94%,transparent 94%)',
  'nn-sel-bg': '#FFF27A',
  'nn-scroll': '#E2C48E',
  'nn-switch-off': '#E8D9BE',
  'nn-eye': '#366817',
  'nn-eye-lit': '#8FD14F',
  'nn-term-bg': '#23160D',
  'nn-term-tabs': '#2A1D12',
  'nn-term-fg': '#FBF6EA',
  'nn-term-hover': '#3A2A1B',
  'nn-polaroid-bg': '#FFFDF6',
  'nn-polaroid-cap': '#8A5524',
  'nn-tape': 'rgba(255,239,74,.88)',
  'nn-tape-border': 'rgba(154,90,30,.45)',
  // 方格手账纸底：24px 淡棕方格线 + 右上角柠檬黄环境光（base.css 贴在主区/侧栏背景上）
  'nn-paper':
    'linear-gradient(rgba(188,118,48,.075) 1px, transparent 1px),' +
    'linear-gradient(90deg, rgba(188,118,48,.075) 1px, transparent 1px),' +
    'radial-gradient(620px 380px at 92% -8%, rgba(255,236,90,.46), transparent 70%)',
  'nn-paper-size': '24px 24px,24px 24px,auto',
  // 手绘形状：四角半径刻意不对称（歪圆角）
  'nn-wobble': '255px 15px 225px 15px / 15px 225px 15px 255px',
  'nn-wobble-2': '15px 255px 15px 225px / 225px 15px 255px 15px',
  'nn-wobble-sm': '185px 12px 165px 10px / 10px 165px 12px 185px',
  'nn-head-wobble': '255px 15px 0 0 / 15px 225px 0 0',
  'nn-tab-wobble': '160px 10px 0 0 / 10px 10px 0 0',
  // 奶蛙贴图（仅奶蛙主题使用；透明立绘 + 成年奶蛙相片贴纸）
  'nn-wa-read': `url("${waRead}")`,
  'nn-wa-blink': `url("${waBlink}")`,
  'nn-wa-stand': `url("${waStand}")`,
  'nn-wa-egg': `url("${waEgg}")`,
  'nn-wa-doze': `url("${waDoze}")`,
  'nn-wa-note': `url("${waNote}")`,
  'nn-wa-adult-side': `url("${waAdultSide}")`,
  'nn-wa-adult-work': `url("${waAdultWork}")`,
  'nn-wa-adult-sleep': `url("${waAdultSleep}")`,
  'nn-wa-adult-santa': `url("${waAdultSanta}")`,
};

/** 奶蛙主题 · 夜：底 #1C1712，柠檬黄压暗一档（#FFEF4A → #D9CC3E），描边/投影同步压暗。
 *  形状与贴图令牌沿用浅色表（同一元素上两层变量叠加，未覆写的键自动继承）。 */
const VARS_NAINAI_DARK: Record<string, string> = {
  'tt-primary': '#D9CC3E',
  'tt-primary-bg': '#3A2D18',
  'tt-primary-border': '#8F5D2A',
  'tt-success': '#8FD14F',
  'tt-warning': '#E3A548',
  'tt-error': '#F0715C',
  'tt-layout-bg': '#1C1712',
  'tt-container-bg': '#262019',
  'tt-split': '#3B2F24',
  'tt-border': '#8F5D2A',
  'tt-text': '#FBF6EA',
  'tt-text-2': 'rgba(251,246,234,.68)',
  'tt-text-3': 'rgba(251,246,234,.44)',
  'tt-titlebar-bg': '#201A14',
  'tt-titlebar-fg': '#FBF6EA',
  'tt-fill': '#30261A',
  'nn-yellow-bright': '#E6DB5A',
  'nn-belly': '#3A2D18',
  'nn-belly-2': '#33291A',
  'nn-pencil': '#C98F3E',
  'nn-ink': '#2B1809',
  'nn-link': '#E6DB5A',
  'nn-menu-fg': '#EAD9BE',
  'nn-menu-ic': '#D9B27A',
  'nn-menu-hover-ic': '#E6DB5A',
  'nn-card-head': '#30261A',
  'nn-code-bg': '#1A1410',
  'nn-hard': 'rgba(110,71,31,.78)',
  'nn-pencil-shadow': 'rgba(0,0,0,.45)',
  'nn-btn-shadow': 'rgba(0,0,0,.5)',
  'nn-pop-shadow': 'rgba(0,0,0,.4)',
  'nn-modal-shadow': 'rgba(0,0,0,.45)',
  'nn-mascot-shadow': 'rgba(0,0,0,.35)',
  'nn-dot': 'rgba(255,236,110,.05)',
  'nn-glow': 'rgba(255,224,50,.14)',
  'nn-rail-bg': '#221B15',
  'nn-rail-fg': '#D9B27A',
  'nn-topbar-bg': 'linear-gradient(180deg,#241D16 0%,#201A14 100%)',
  'nn-pathbar-bg': 'linear-gradient(180deg,#201A14 0%,#1D1712 100%)',
  'nn-statusbar-bg': '#201A14',
  'nn-kpi-bg': 'linear-gradient(180deg,#2E251B 0%,#262019 70%)',
  'nn-kpi-title': 'rgba(251,246,234,.72)',
  'nn-highlight':
    'linear-gradient(180deg,transparent 56%,rgba(217,204,62,.34) 56%,rgba(217,204,62,.34) 94%,transparent 94%)',
  'nn-sel-bg': '#D9CC3E',
  'nn-scroll': '#5A452E',
  'nn-switch-off': '#3B2F24',
  'nn-eye': '#8FD14F',
  'nn-eye-lit': '#8FD14F',
  'nn-term-bg': '#23160D',
  'nn-term-tabs': '#2A1D12',
  'nn-term-fg': '#FBF6EA',
  'nn-term-hover': '#3A2A1B',
  'nn-polaroid-bg': '#2E251B',
  'nn-polaroid-cap': '#E6DB5A',
  'nn-tape': 'rgba(255,239,74,.88)',
  'nn-tape-border': 'rgba(154,90,30,.45)',
  'nn-paper':
    'linear-gradient(rgba(255,236,110,.05) 1px, transparent 1px),' +
    'linear-gradient(90deg, rgba(255,236,110,.05) 1px, transparent 1px),' +
    'radial-gradient(620px 380px at 92% -8%, rgba(255,224,50,.14), transparent 70%)',
};

/**
 * 流光玻璃的整页"环境光"底：多层径向光斑叠加线性渐变（fixed 不随滚动）。
 * v2：光斑饱和度拉高（此前太淡，玻璃后面没有东西可透）。
 */
export const GLASS_BG_GRADIENT =
  'radial-gradient(1200px 800px at 12% 8%, rgba(124,92,255,.5), transparent 55%),' +
  'radial-gradient(1000px 700px at 88% 14%, rgba(255,140,205,.45), transparent 55%),' +
  'radial-gradient(1100px 900px at 75% 85%, rgba(94,214,255,.42), transparent 55%),' +
  'radial-gradient(900px 700px at 20% 90%, rgba(255,196,140,.3), transparent 55%),' +
  'linear-gradient(160deg,#dfe6ff 0%,#f2e3ff 35%,#ffe6f2 60%,#e2f2ff 100%) fixed';

export const THEME_STYLE_ID = 'tt-theme-vars';

/** 电光红发光的统一光晕（OLED 黑底上红色 box-shadow 即"发光"观感）。 */
const OLED_GLOW = 'rgba(255,59,71,.4)';
/** 赛博朋克的霓虹青光晕。 */
const CYBER_GLOW = 'rgba(0,240,255,.38)';

/** 手绘不等圆角：四角半径刻意不对称，模拟铅笔手绘框的抖动感（经典 CSS 技巧）。 */
const SKETCH_RADIUS_BTN = '255px 15px 225px 15px / 15px 225px 15px 255px';
const SKETCH_RADIUS_CARD = '15px 255px 15px 225px / 225px 15px 255px 15px';

/** 生成变量表样式文本：浅色进 :root，深色进 html[data-tt-dark="1"]；
 *  oled/cyberpunk 在深色基础上覆写（必伴随 data-tt-dark="1"）并附霓虹发光规则；
 *  sketch 为浅色覆写（data-tt-dark="0"）并附手绘线条形状规则。 */
export function themeVarsCss(): string {
  const toCss = (vars: Record<string, string>): string =>
    Object.entries(vars)
      .map(([k, v]) => `--${k}:${v};`)
      .join('');
  const light = toCss(VARS_LIGHT);
  const dark = toCss(VARS_DARK);
  const oled = toCss(VARS_OLED);
  const cyber = toCss(VARS_CYBERPUNK);
  const sketch = toCss(VARS_SKETCH);
  const glass = toCss(VARS_GLASS);
  const nainai = toCss(VARS_NAINAI);
  const nainaiDark = toCss(VARS_NAINAI_DARK);
  const neon = [
    `html[data-tt-oled="1"] .ant-btn-primary{box-shadow:0 0 10px ${OLED_GLOW}}`,
    `html[data-tt-oled="1"] .ant-btn-primary:not(:disabled):hover{box-shadow:0 0 14px rgba(255,59,71,.6)}`,
    `html[data-tt-oled="1"] .ant-switch-checked{box-shadow:0 0 8px ${OLED_GLOW}}`,
    `html[data-tt-oled="1"] .ant-checkbox-checked .ant-checkbox-inner,html[data-tt-oled="1"] .ant-radio-checked .ant-radio-inner{border-color:#ff3b47;box-shadow:0 0 6px ${OLED_GLOW}}`,
    `html[data-tt-cyber="1"] .ant-btn-primary{box-shadow:0 0 10px ${CYBER_GLOW}}`,
    `html[data-tt-cyber="1"] .ant-btn-primary:not(:disabled):hover{box-shadow:0 0 14px rgba(0,240,255,.6)}`,
    `html[data-tt-cyber="1"] .ant-switch-checked{box-shadow:0 0 8px ${CYBER_GLOW}}`,
    `html[data-tt-cyber="1"] .ant-checkbox-checked .ant-checkbox-inner,html[data-tt-cyber="1"] .ant-radio-checked .ant-radio-inner{border-color:#00f0ff;box-shadow:0 0 6px ${CYBER_GLOW}}`,
    `html[data-tt-cyber="1"] .ant-menu-item-selected{box-shadow:inset 2px 0 0 #ff2a6d}`,
  ].join('');
  const handDrawn = [
    `html[data-tt-sketch="1"] .ant-btn{border-radius:${SKETCH_RADIUS_BTN};border-width:1.5px}`,
    `html[data-tt-sketch="1"] .ant-btn-primary{border-color:#3a362f}`,
    `html[data-tt-sketch="1"] .ant-card{border-radius:${SKETCH_RADIUS_CARD};border:1.5px solid #c9c0ae;box-shadow:2px 3px 0 rgba(61,58,52,.12)}`,
    `html[data-tt-sketch="1"] .ant-modal .ant-modal-content{border-radius:${SKETCH_RADIUS_CARD};border:1.5px solid #c9c0ae;box-shadow:3px 4px 0 rgba(61,58,52,.14)}`,
    `html[data-tt-sketch="1"] .ant-tag{border-radius:${SKETCH_RADIUS_BTN};border-width:1px}`,
  ].join('');
  // 流光玻璃（glass v2，用户反馈"背景太淡、玻璃后面没东西可透、卡片是白底方框"）：
  // 环境光透过玻璃 + 厚圆角 + 顶部内高光 + 细描边的面板质感。
  // blur 只挂 .tt-glass-surface（壳层容器）与 antd 少数大表面，不全量铺开（GPU 成本可控）。
  const glassRules = [
    // 壳层玻璃表面（App 顶栏/域条/路径条/状态栏挂 tt-glass-surface）：
    // 更透（.42）+ blur 24 + saturate 160 + 顶部内高光——"环境光透过玻璃"的核心
    `html[data-tt-glass="1"] .tt-glass-surface{background:var(--tt-container-bg);backdrop-filter:blur(24px) saturate(160%);-webkit-backdrop-filter:blur(24px) saturate(160%);box-shadow:inset 0 1px 0 rgba(255,255,255,.65)}`,
    // antd 大表面玻璃化（厚圆角 16 + 内高光 + 柔和大投影）
    `html[data-tt-glass="1"] .ant-card:not(.ant-card-ghost){background:rgba(255,255,255,.5);backdrop-filter:blur(24px) saturate(160%);-webkit-backdrop-filter:blur(24px) saturate(160%);border:1px solid rgba(255,255,255,.7);box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 10px 36px rgba(93,76,180,.14);border-radius:16px}`,
    `html[data-tt-glass="1"] .ant-modal .ant-modal-content{background:rgba(255,255,255,.86);backdrop-filter:blur(28px) saturate(160%);-webkit-backdrop-filter:blur(28px) saturate(160%);border:1px solid rgba(255,255,255,.8);box-shadow:inset 0 1px 0 rgba(255,255,255,.8),0 24px 72px rgba(93,76,180,.26);border-radius:18px}`,
    `html[data-tt-glass="1"] .ant-table{background:rgba(255,255,255,.4)}`,
    `html[data-tt-glass="1"] .ant-table-wrapper .ant-table-container table .ant-table-thead>tr>th{background:rgba(255,255,255,.5)}`,
    // 浮层：下拉/消息/气泡玻璃化（短暂表面，blur 开销可接受）
    `html[data-tt-glass="1"] .ant-select-dropdown,html[data-tt-glass="1"] .ant-dropdown-menu{background:rgba(255,255,255,.85);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.75);border-radius:12px;box-shadow:0 12px 44px rgba(93,76,180,.2)}`,
    `html[data-tt-glass="1"] .ant-message-notice-content,html[data-tt-glass="1"] .ant-notification-notice{background:rgba(255,255,255,.84);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.8);border-radius:12px;box-shadow:0 12px 44px rgba(93,76,180,.2)}`,
    // 代码/编辑器表面保持实底（可读性优先，玻璃只给壳）
    `html[data-tt-glass="1"] .cm-editor{background:#ffffff}`,
  ].join('');
  // 选中与悬停强化（全主题生效——用户反馈默认主题选中不清晰、左侧上半部无选中效果）：
  // 菜单选中项统一「主色底 + 左侧 2px 指示条」，悬停统一中性底；html 前缀特异性压过 antd 默认。
  const selectionRules = [
    `html .ant-menu-item.ant-menu-item-selected{background:var(--tt-primary-bg);box-shadow:inset 2px 0 0 var(--tt-primary)}`,
    `html .ant-menu-light .ant-menu-item:not(.ant-menu-item-selected):hover,html .ant-menu-light .ant-menu-submenu-title:hover{background:rgba(127,127,127,.1)}`,
    `html .ant-menu-submenu-title.ant-menu-submenu-selected{color:var(--tt-primary)}`,
    // Segmented 选中块加重（默认主题下选中不明显的主要抱怨点之一）
    `html .ant-segmented .ant-segmented-item-selected{box-shadow:0 1px 6px rgba(0,0,0,.14)}`,
    // 表格行 hover 统一反馈
    `html .ant-table-wrapper .ant-table-tbody>tr.ant-table-row:hover>td{background:var(--tt-primary-bg)}`,
  ].join('');
  // 动效（全局唯一开关 html[data-tt-effects]，默认 1；外观卡可关）：
  // 全部走 transition/transform（合成层属性）保证流畅；关闭时零动画零过渡。
  const motionRules = [
    `html[data-tt-effects="1"] .ant-menu-item,html[data-tt-effects="1"] .ant-menu-submenu-title{transition:background-color .18s cubic-bezier(.2,.7,.3,1),color .18s cubic-bezier(.2,.7,.3,1),box-shadow .18s cubic-bezier(.2,.7,.3,1)}`,
    `html[data-tt-effects="1"] .ant-btn,html[data-tt-effects="1"] .ant-segmented-item,html[data-tt-effects="1"] .ant-switch,html[data-tt-effects="1"] .ant-input,html[data-tt-effects="1"] .ant-select-selector{transition:all .18s cubic-bezier(.2,.7,.3,1)}`,
    // 项目卡：hover 上浮 + 阴影加深（data-testid 稳定选择器；受控于动效开关）
    `html[data-tt-effects="1"] [data-testid="project-card"]{transition:transform .2s cubic-bezier(.2,.8,.25,1),box-shadow .2s cubic-bezier(.2,.8,.25,1),border-color .2s cubic-bezier(.2,.8,.25,1)}`,
    `html[data-tt-effects="1"] [data-testid="project-card"]:hover{transform:translateY(-3px);box-shadow:0 12px 32px rgba(0,0,0,.14)}`,
    `html[data-tt-effects="1"] [data-testid="project-card"]:active{transform:translateY(-1px) scale(.995)}`,
    // Modal 内容出入场更顺的缩放曲线（antd 自带动画仍在，这里只调曲线）
    `html[data-tt-effects="1"] .ant-modal{transition:transform .22s cubic-bezier(.2,.8,.25,1),opacity .22s ease}`,
  ].join('');
  return (
    `:root{${light}}html[data-tt-dark="1"]{${dark}}` +
    `html[data-tt-oled="1"]{${oled}}html[data-tt-cyber="1"]{${cyber}}` +
    `html[data-tt-sketch="1"]{${sketch}}html[data-tt-glass="1"]{${glass}}` +
    // 奶蛙主题：浅色表打在 data-tt-nainai 上；夜间是同一元素再叠 data-tt-dark（覆写为深棕+压暗柠檬黄）
    `html[data-tt-nainai="1"]{${nainai}}` +
    `html[data-tt-nainai="1"][data-tt-dark="1"]{${nainaiDark}}` +
    `${neon}${handDrawn}${glassRules}${selectionRules}${motionRules}`
  );
}

/** 各主题变量表（applyThemeVars、titleBarOverlayColors、antdThemeConfig 共用，保持取色单一来源）。 */
const VARS_BY_THEME: Record<ResolvedTheme, Record<string, string>> = {
  light: VARS_LIGHT,
  dark: VARS_DARK,
  oled: VARS_OLED,
  cyberpunk: VARS_CYBERPUNK,
  sketch: VARS_SKETCH,
  glass: VARS_GLASS,
  nainai: VARS_NAINAI,
  'nainai-dark': VARS_NAINAI_DARK,
};

function varsFor(resolved: ResolvedTheme): Record<string, string> {
  return VARS_BY_THEME[resolved];
}

/** 把变量表写入文档（幂等；只创建一次 <style>，之后仅切换 html 上的 data-tt-*）。 */
export function applyThemeVars(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(THEME_STYLE_ID);
  if (el === null) {
    el = document.createElement('style');
    el.id = THEME_STYLE_ID;
    el.textContent = themeVarsCss();
    document.head.appendChild(el);
  }
  const darkLike = isDarkTheme(resolved);
  document.documentElement.dataset['ttDark'] = darkLike ? '1' : '0';
  document.documentElement.dataset['ttOled'] = resolved === 'oled' ? '1' : '0';
  document.documentElement.dataset['ttCyber'] = resolved === 'cyberpunk' ? '1' : '0';
  document.documentElement.dataset['ttSketch'] = resolved === 'sketch' ? '1' : '0';
  document.documentElement.dataset['ttGlass'] = resolved === 'glass' ? '1' : '0';
  document.documentElement.dataset['ttNainai'] =
    resolved === 'nainai' || resolved === 'nainai-dark' ? '1' : '0';
  // 让浏览器原生控件（滚动条、表单、默认底色）也跟随深浅，避免"深色页面配白滚动条"
  document.documentElement.style.colorScheme = darkLike ? 'dark' : 'light';
  const vars = varsFor(resolved);
  // glass 的整页底是渐变（inline 优先级高于 CSS 规则段，必须在这里写）
  const bg = resolved === 'glass' ? GLASS_BG_GRADIENT : (vars['tt-layout-bg'] ?? '');
  document.documentElement.style.background = bg;
  document.body.style.background = bg;
}

/**
 * titleBarOverlay 窗控区配色（第 89 轮）：主题解析后经 preload 桥上报主进程
 * setTitleBarOverlay，让系统 ─□× 随各主题变色。OS 窗控限实色 hex，glass 取近似实色；
 * 兜底值与 VARS_LIGHT 的 titlebar 两键一致（与 main.cjs 构造默认对齐）。
 */
export function titleBarOverlayColors(resolved: ResolvedTheme): { color: string; symbolColor: string } {
  const vars = varsFor(resolved);
  return { color: vars['tt-titlebar-bg'] ?? '#f6f8fa', symbolColor: vars['tt-titlebar-fg'] ?? '#1f2328' };
}

/** 语义色常量（组件内唯一允许的取色来源，值与深浅无关，实际色值随 html[data-tt-dark] 切换）。 */
export const SEMANTIC = {
  primary: 'var(--tt-primary)',
  primaryBg: 'var(--tt-primary-bg)',
  primaryBorder: 'var(--tt-primary-border)',
  success: 'var(--tt-success)',
  warning: 'var(--tt-warning)',
  error: 'var(--tt-error)',
  layoutBg: 'var(--tt-layout-bg)',
  /** 容器底色（卡片/侧栏/弹层） */
  containerBg: 'var(--tt-container-bg)',
  /** 分割线与卡片描边（对应 AntD token.colorSplit / colorBorderSecondary） */
  split: 'var(--tt-split)',
  /** 控件描边（对应 token.colorBorder） */
  border: 'var(--tt-border)',
  text: 'var(--tt-text)',
  textSecondary: 'var(--tt-text-2)',
  textTertiary: 'var(--tt-text-3)',
} as const;

export function langColor(language: string): string {
  return GITHUB_LANG_COLORS[language] ?? GITHUB_LANG_COLORS['Other'] ?? '#8b949e';
}

/** 项目徽标色板（2026-11-03 用户拍板：侧栏/卡片按项目稳定着色，替代单一主色）。
 *  中饱和度 10 色，白字在其上、其上叠白字在浅色/玻璃/深色主题下均可读。 */
export const PROJECT_BADGE_COLORS: readonly string[] = [
  '#3b82f6', // 蓝
  '#8b5cf6', // 紫
  '#10b981', // 绿
  '#f59e0b', // 琥珀
  '#ef4444', // 红
  '#06b6d4', // 青
  '#ec4899', // 粉
  '#84cc16', // 黄绿
  '#6366f1', // 靛
  '#f97316', // 橙
];

/** 按项目 id 稳定着色：同一项目永远同一颜色（id 不随改名变化，别名/目录名改名不跳色）。 */
export function projectBadgeColor(projectId: string): string {
  let h = 0;
  for (let i = 0; i < projectId.length; i++) h = (h * 31 + projectId.charCodeAt(i)) >>> 0;
  return PROJECT_BADGE_COLORS[h % PROJECT_BADGE_COLORS.length] ?? PROJECT_BADGE_COLORS[0] ?? '#3b82f6';
}

export function antdThemeConfig(resolved: ResolvedTheme): ThemeConfig {
  // 深色系（dark/oled/cyberpunk/nainai-dark）走 darkAlgorithm；浅色系（light/sketch/glass/nainai）
  // 走 defaultAlgorithm——组件明暗关系一致，只是换一套真实 hex 让 AntD 推导派生色
  const algorithm = isDarkTheme(resolved) ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm;
  // 这里必须给真实 hex（AntD 要用它推导 hover/active 等派生色，传 var() 会算不出派生色）；
  // 取值与上面的变量表同源，保证「AntD 组件底色」与「自绘容器底色」是同一套色。
  // glass 的色板给半透明 surface 全部走不透明白（AntD 对 rgba 派生不可靠）。
  const v = resolved === 'glass' ? { ...VARS_GLASS, 'tt-container-bg': '#ffffff' } : varsFor(resolved);
  const base: ThemeConfig = {
    algorithm,
    token: {
      colorPrimary: v['tt-primary'],
      colorInfo: v['tt-primary'],
      colorSuccess: v['tt-success'],
      colorWarning: v['tt-warning'],
      colorError: v['tt-error'],
      colorBgLayout: v['tt-layout-bg'],
      colorBgContainer: v['tt-container-bg'],
      colorBorder: v['tt-border'],
      colorBorderSecondary: v['tt-split'],
      colorText: v['tt-text'],
      colorTextSecondary: v['tt-text-2'],
      colorTextTertiary: v['tt-text-3'],
      // 排版语言（用户给参考图后全局统一）：更小更精的字号 + 宽松行距 + 大圆角——
      // 参考图（文档式 UI）的舒服观感 = 13px 级正文、1.65 行距、8~14px 圆角、留白宽松
      fontSize: 13,
      lineHeight: 1.65,
      borderRadius: 8,
    },
    components: {
      Card: { borderRadiusLG: 12 },
      Modal: { borderRadiusLG: 14 },
      Menu: { itemBorderRadius: 8, itemBg: 'transparent', itemHeight: 36 },
      Tag: { borderRadiusSM: 4 },
      Segmented: { borderRadiusSM: 6 },
      Button: { borderRadius: 8 },
      Layout: { bodyBg: v['tt-layout-bg'] },
    },
  };
  // 奶蛙主题：主色是高亮柠檬黄——AntD 默认把主色当链接色/实心按钮文字对比色，直接用会
  // 出现「黄底白字/黄字米底」看不清；这里把实心按钮文字改成墨棕、链接/主色文字改成可读的棕/亮黄，
  // 浮层底色对齐奶蛙容器底色。手绘形状（歪圆角/铅笔线/硬投影）交给 base.css 的 nainai 规则段。
  if (resolved === 'nainai' || resolved === 'nainai-dark') {
    base.token = {
      ...base.token,
      colorTextLightSolid: v['nn-ink'],
      colorLink: v['nn-link'],
      colorPrimaryText: v['nn-link'],
      colorBgElevated: v['tt-container-bg'],
    };
  }
  // glass：玻璃化交给 themeVarsCss 的 glassRules（CSS 直控 Card/Modal/Table 底色与 blur）
  if (resolved === 'glass') {
    base.token = {
      ...base.token,
      colorBgContainer: '#ffffff',
      colorBgLayout: '#e9edfb',
      colorBorder: 'rgba(124,92,255,.22)',
      colorBorderSecondary: 'rgba(255,255,255,.75)',
      borderRadius: 10,
    };
    base.components = {
      ...base.components,
      Card: { borderRadiusLG: 16 },
      Modal: { borderRadiusLG: 18, contentBg: 'rgba(255,255,255,.86)' },
      Table: { colorBgContainer: 'rgba(255,255,255,.4)', headerBg: 'rgba(255,255,255,.5)' },
      Button: { borderRadius: 10 },
    };
  }
  return base;
}

export function componentSizeOf(density: string): 'small' | 'middle' | 'large' {
  return density === 'small' ? 'small' : density === 'large' ? 'large' : 'middle';
}
