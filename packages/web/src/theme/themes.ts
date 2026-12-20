/**
 * 主题清单（唯一来源）：路径条主题下拉、设置页外观分段、命令「切换主题（循环）」与
 * 首帧主题缓存校验共用这一份，避免多处各自维护导致「设置里有、下拉里没有」。
 * 本文件刻意不依赖 antd，方便纯逻辑模块（命令注册表、单测）直接引用。
 */
import type { ThemeMode } from './tokens';

export interface ThemeOption {
  value: ThemeMode;
  label: string;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: 'light', label: '浅色（默认）' },
  { value: 'dark', label: '深色' },
  { value: 'oled', label: '电红色发光' },
  { value: 'cyberpunk', label: '赛博朋克' },
  { value: 'sketch', label: '极简手绘' },
  { value: 'glass', label: '流光玻璃' },
  { value: 'nainai', label: '奶蛙主题' },
  { value: 'nainai-dark', label: '奶蛙主题 · 夜' },
  { value: 'system', label: '跟随系统' },
];

/** 是否是可识别的主题值（服务端/本地缓存里的未知值一律回退 null，不当作主题用）。 */
export function isThemeMode(v: unknown): v is ThemeMode {
  return typeof v === 'string' && THEME_OPTIONS.some((o) => o.value === v);
}
