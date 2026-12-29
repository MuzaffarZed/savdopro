import type { ReactNode } from "react";

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end sm:justify-between gap-1.5 sm:gap-3 border-b border-border/80 bg-background/95 px-3 sm:px-4 lg:px-6 py-2.5 sm:py-4 sticky top-0 z-20">
      <div className="min-w-0">
        <h1 className="text-base sm:text-xl font-bold tracking-tight truncate">{title}</h1>
        {description && <div className="mt-0.5 text-[11px] sm:text-sm text-muted-foreground hidden sm:block">{description}</div>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 -mx-0.5 px-0.5 overflow-x-auto sm:overflow-visible no-scrollbar">{action}</div>}
    </div>
  );
}
