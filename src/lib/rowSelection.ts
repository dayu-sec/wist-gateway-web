import { useCallback, useMemo, useState } from "react";

/**
 * 表格行选择（批量授权用）。
 *
 * 只按 key 记「选了谁」：数据刷新（轮询）后行对象会换，但 key 不变；刷新时
 * 已经消失的行会在 `selectedKeys(rows)` 里自然被过滤掉，不会带着幽灵 key 去写接口。
 */
export interface RowSelection {
  selected: Set<string>;
  isSelected: (key: string) => boolean;
  toggle: (key: string) => void;
  /** 全选 / 取消全选（传当前表格的行 key）。 */
  toggleAll: (keys: string[]) => void;
  clear: () => void;
  allSelected: (keys: string[]) => boolean;
  /** 当前仍存在的选中 key（按表格顺序，稳定）。 */
  selectedKeys: (keys: string[]) => string[];
}

export function useRowSelection(): RowSelection {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const isSelected = useCallback((key: string) => selected.has(key), [selected]);

  const toggle = useCallback((key: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleAll = useCallback((keys: string[]) => {
    setSelected((previous) => {
      const all = keys.length > 0 && keys.every((key) => previous.has(key));
      return all ? new Set() : new Set(keys);
    });
  }, []);

  const clear = useCallback(() => setSelected(new Set()), []);

  const allSelected = useCallback(
    (keys: string[]) => keys.length > 0 && keys.every((key) => selected.has(key)),
    [selected],
  );

  const selectedKeys = useCallback(
    (keys: string[]) => keys.filter((key) => selected.has(key)),
    [selected],
  );

  return useMemo(
    () => ({
      selected,
      isSelected,
      toggle,
      toggleAll,
      clear,
      allSelected,
      selectedKeys,
    }),
    [selected, isSelected, toggle, toggleAll, clear, allSelected, selectedKeys],
  );
}
