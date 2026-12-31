/**
 * 主色筛选 Popover（T-169）：12 色点收进「颜色」面板。
 * 面板内色点 22px，带名称与命中数；选中后按钮显示「主色：红 ×」。
 * 主色筛选只在网格 / 计数 / 灯箱生效，不收缩左树（见 T-165）。
 */
import { useState } from 'react';
import { Button, Popover } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { COLOR_BUCKETS } from './mediaDerivative';

export interface ColorFilterPopoverProps {
  value: string | null;
  onChange: (next: string | null) => void;
  /** 每个色桶命中数（按 25% 阈值统计） */
  counts: Record<string, number>;
}

export function ColorFilterPopover({ value, onChange, counts }: ColorFilterPopoverProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const selected = value === null ? null : (COLOR_BUCKETS.find((b) => b.id === value) ?? null);

  const content = (
    <div className="tt-color-pop" data-testid="media-color-panel">
      <div className="tt-color-pop-grid">
        {COLOR_BUCKETS.map((b) => {
          const on = value === b.id;
          const count = counts[b.id] ?? 0;
          return (
            <button
              key={b.id}
              type="button"
              className={`tt-color-pop-item${on ? ' is-on' : ''}`}
              data-testid={`media-color-${b.id}`}
              aria-pressed={on}
              title={`主色：${b.name}（${count} 项）`}
              onClick={() => {
                onChange(on ? null : b.id);
                setOpen(false);
              }}
            >
              <span className="tt-color-pop-dot" style={{ background: b.css }} />
              <span className="tt-color-pop-name">{b.name}</span>
              <span className="tt-color-pop-count">{count}</span>
            </button>
          );
        })}
      </div>
      {value !== null && (
        <button
          type="button"
          className="tt-color-pop-clear"
          onClick={() => {
            onChange(null);
            setOpen(false);
          }}
        >
          清除主色筛选
        </button>
      )}
    </div>
  );

  return (
    <Popover open={open} onOpenChange={setOpen} trigger="click" placement="bottomLeft" content={content}>
      <Button
        size="small"
        data-testid="media-color-popover-btn"
        aria-label="主色筛选"
        title="按主色筛选（色桶占比 ≥ 25% 视为命中）"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
      >
        <span
          className="tt-color-pop-dot"
          style={{
            width: 10,
            height: 10,
            background: selected?.css ?? 'conic-gradient(#f55, #fa0, #3c3, #3af, #a3f, #f55)',
          }}
        />
        <span>{selected === null ? '颜色' : `主色：${selected.name}`}</span>
        {selected !== null && (
          <span
            role="button"
            tabIndex={0}
            aria-label="清除主色筛选"
            data-testid="media-color-clear"
            className="tt-color-pop-x"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onChange(null);
              }
            }}
          >
            <CloseOutlined />
          </span>
        )}
      </Button>
    </Popover>
  );
}
