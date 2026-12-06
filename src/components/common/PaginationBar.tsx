import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  totalItems: number;
  page: number;
  pageSize: number;
  showAll: boolean;
  onPageChange: (nextPage: number) => void;
  onToggleShowAll?: () => void;
  itemLabel?: string;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  totalItems,
  page,
  pageSize,
  showAll,
  onPageChange,
  onToggleShowAll,
  itemLabel = 'records'
}) => {
  if (totalItems <= pageSize && !showAll) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = showAll ? 1 : (safePage - 1) * pageSize + 1;
  const endIdx = showAll ? totalItems : Math.min(totalItems, safePage * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
      <div className="font-medium tabular-nums">
        Showing <span className="font-bold text-slate-900 dark:text-white">{startIdx}</span>–
        <span className="font-bold text-slate-900 dark:text-white">{endIdx}</span> of{' '}
        <span className="font-bold text-slate-900 dark:text-white">{totalItems}</span> {itemLabel}
      </div>

      <div className="flex items-center gap-2">
        {onToggleShowAll && totalItems <= 600 && (
          <button
            type="button"
            onClick={onToggleShowAll}
            className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            {showAll ? `Paginate (${pageSize})` : 'Show All'}
          </button>
        )}

        {!showAll && totalPages > 1 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => onPageChange(safePage - 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <span className="px-2 py-1 text-[11px] font-bold tabular-nums text-slate-700 dark:text-slate-200">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => onPageChange(safePage + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-bold transition-colors cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
