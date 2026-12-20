/** projectBadgeColor 单测（2026-11-03）——「按项目稳定着色」的回归锚点：
 *  同一项目永远同一颜色（侧栏 18px 与卡片 24px 同组件同色），改名不跳色（按 id 哈希）。
 *  另含主题清单/奶蛙主题（手绘版）的回归锚点（2026-12-20）。 */
import { describe, expect, it } from 'vitest';
import { theme as antdTheme } from 'antd';
import {
  antdThemeConfig,
  isDarkTheme,
  isThemeMode,
  PROJECT_BADGE_COLORS,
  projectBadgeColor,
  themeVarsCss,
  THEME_OPTIONS,
  titleBarOverlayColors,
} from './tokens';

describe('projectBadgeColor', () => {
  it('同一 id 恒同色；结果恒在色板内', () => {
    const ids = ['01ABCDEF', 'b', 'zzz-长id-项目', 'x'];
    for (const id of ids) {
      expect(projectBadgeColor(id)).toBe(projectBadgeColor(id));
      expect(PROJECT_BADGE_COLORS).toContain(projectBadgeColor(id));
    }
  });
  it('色板 10 色互不相同（同色项目多时仍有区分度）', () => {
    expect(PROJECT_BADGE_COLORS).toHaveLength(10);
    expect(new Set(PROJECT_BADGE_COLORS).size).toBe(10);
  });
});

describe('THEME_OPTIONS（主题清单唯一来源）', () => {
  it('覆盖全部主题值且不重复（路径条下拉/设置页/命令循环共用）', () => {
    const values = THEME_OPTIONS.map((o) => o.value);
    expect(values).toEqual([
      'light',
      'dark',
      'oled',
      'cyberpunk',
      'sketch',
      'glass',
      'nainai',
      'nainai-dark',
      'system',
    ]);
    expect(new Set(values).size).toBe(values.length);
    for (const o of THEME_OPTIONS) {
      expect(o.label.trim()).not.toBe('');
      expect(isThemeMode(o.value)).toBe(true);
    }
  });
  it('未知值不被当作主题', () => {
    expect(isThemeMode('nope')).toBe(false);
    expect(isThemeMode(null)).toBe(false);
    expect(isThemeMode(42)).toBe(false);
  });
});

describe('奶蛙主题（手绘版）令牌', () => {
  const css = themeVarsCss();
  it('浅色/夜间两套变量表都输出：柠檬黄主色 + 夜间深棕底', () => {
    expect(css).toContain('html[data-tt-nainai="1"]{');
    expect(css).toContain('html[data-tt-nainai="1"][data-tt-dark="1"]{');
    expect(css).toMatch(/html\[data-tt-nainai="1"\]\{[^}]*--tt-primary:#FFEF4A;/);
    expect(css).toMatch(/html\[data-tt-nainai="1"\]\{[^}]*--tt-layout-bg:#FFF6D8;/);
    expect(css).toMatch(
      /html\[data-tt-nainai="1"\]\[data-tt-dark="1"\]\{[^}]*--tt-primary:#D9CC3E;[^}]*--tt-layout-bg:#1C1712;/,
    );
  });
  it('奶蛙贴图以 url(...) 变量输出（构建后为资源地址，不留空 url）', () => {
    for (const k of ['nn-wa-read', 'nn-wa-blink', 'nn-wa-stand', 'nn-wa-adult-side', 'nn-wa-adult-work']) {
      expect(css).toMatch(new RegExp(`--${k}:url\\("[^"]+"\\)`));
    }
    expect(css).not.toContain('url("")');
  });
  it('深浅归属：浅色走 defaultAlgorithm，夜间走 darkAlgorithm；标题栏窗控取标题栏令牌', () => {
    expect(isDarkTheme('nainai')).toBe(false);
    expect(isDarkTheme('nainai-dark')).toBe(true);
    expect(antdThemeConfig('nainai').algorithm).toBe(antdTheme.defaultAlgorithm);
    expect(antdThemeConfig('nainai-dark').algorithm).toBe(antdTheme.darkAlgorithm);
    expect(titleBarOverlayColors('nainai')).toEqual({ color: '#FFFAE0', symbolColor: '#4A2C14' });
    expect(titleBarOverlayColors('nainai-dark')).toEqual({ color: '#201A14', symbolColor: '#FBF6EA' });
  });
  it('主按钮文字用墨棕（柠檬黄底上不能配白字）', () => {
    expect(antdThemeConfig('nainai').token?.colorTextLightSolid).toBe('#4A2C14');
    expect(antdThemeConfig('nainai-dark').token?.colorTextLightSolid).toBe('#2B1809');
  });
});
