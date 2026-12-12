/**
 * 右键菜单贴边定位（0.8.1）。
 *
 * 设计要求（对齐原生菜单 / VSCode / Chrome / 飞书 的右键菜单惯例）：
 * 1. **优先翻转**：右侧放不下就整体挪到指针左侧，下侧放不下就挪到指针上方；
 *    菜单始终紧贴指针，不会"跑到屏幕另一头让用户去找"。
 * 2. 翻转后仍放不下才**平移钳制**，最后才贴边（8px）。
 * 3. 绝不被窗口裁切；内容过高时容器内滚动。
 *
 * 为什么不能用"渲染后量一次再改坐标"：首帧菜单尺寸未稳定（字体/图标/滚动条就位前），
 * 量到的是错值，算出的翻转坐标会偏很远且不会自我纠正
 * （0.8.0 实测：在右下角右键，菜单跑到了左上角）。
 * 这里改成 **锚点 + 实测尺寸** 两个独立输入：锚点固定在指针处，尺寸由 ResizeObserver
 * 持续更新，位置是二者的纯函数——尺寸怎么变都不会算歪。
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

export interface MenuPos {
  x: number;
  y: number;
}

const EDGE = 8;
/** 翻转后与指针之间留的缝隙：原生菜单同款，避免光标压在菜单边缘上看着像"点进菜单" */
const FLIP_GAP = 4;

export interface Placement {
  left: number;
  top: number;
}

/**
 * @param ref 菜单容器 ref（尺寸来源）
 * @param anchor 指针锚点（null = 未打开）
 * @returns 计算出的 left/top；null 表示尺寸尚未测出（调用方可先不渲染，避免第一帧闪在错位置）
 */
export function useMenuPlacement<T extends HTMLElement>(
  ref: RefObject<T | null>,
  anchor: MenuPos | null,
): Placement | null {
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  // 菜单是条件渲染的：挂载时 ref 还是 null，必须等"打开"这一刻再测量
  const open = anchor !== null;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) {
      setSize({ w: 0, h: 0 });
      return undefined;
    }
    const measure = (): void => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    // 字体、图标、滚动条、菜单项数量变化都会改尺寸——必须跟住
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, open]);

  if (anchor === null) return null;
  if (size.w === 0 || size.h === 0) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // 先翻转：右/下放不下就整体搬到指针的左/上方
  const flippedX = anchor.x + size.w > vw - EDGE ? anchor.x - size.w - FLIP_GAP : anchor.x;
  const flippedY = anchor.y + size.h > vh - EDGE ? anchor.y - size.h - FLIP_GAP : anchor.y;

  // 再钳制：翻转后仍越界（菜单比可用空间还大）才平移
  const left = Math.max(EDGE, Math.min(flippedX, vw - size.w - EDGE));
  const top = Math.max(EDGE, Math.min(flippedY, vh - size.h - EDGE));

  return { left, top };
}

/** 菜单容器通用样式：超出视口高度时内部滚动，绝不裁切 */
export const MENU_BOX_STYLE = {
  maxHeight: 'calc(100vh - 16px)',
  overflowY: 'auto' as const,
};
