import React from "react";

export interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: { label: string; onClick?: () => void }[];
  actions?: React.ReactNode;
  compact?: boolean;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  breadcrumbs,
  actions,
  compact = false,
}) => {
  return (
    <div
      className={`flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between min-w-0 max-w-full border-b border-border shrink-0 ${compact ? "gap-3 pb-3.5" : "gap-4 pb-6"
        }`}
    >
      <div className="min-w-0 flex-1">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav
            className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1 flex-wrap"
            aria-label="Breadcrumb"
          >
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.label}>
                {idx > 0 && <span>/</span>}
                {crumb.onClick ? (
                  <button
                    type="button"
                    onClick={crumb.onClick}
                    className="hover:text-foreground transition-colors cursor-pointer"
                  >
                    {crumb.label}
                  </button>
                ) : (
                  <span className="text-foreground font-medium">
                    {crumb.label}
                  </span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground break-words">
          {title}
        </h1>
        {description && (
          <p
            className={`text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed break-words ${compact ? "mt-0.5" : "mt-1"
              }`}
          >
            {description}
          </p>
        )}
      </div>

      {actions && (
        <div className="flex items-center gap-2 min-w-0 max-w-full flex-wrap sm:justify-end">
          {actions}
        </div>
      )}
    </div>
  );
};
