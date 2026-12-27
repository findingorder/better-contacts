import type { SidebarProps } from "./types";

export function Sidebar({ title, actions, children, className = "" }: SidebarProps) {
  return (
    <div className={`fo-sidebar-content ${className}`.trim()}>
      {(title || actions) && (
        <header className="fo-sidebar-header">
          <div className="fo-sidebar-title">{title}</div>
          {actions && <div className="fo-sidebar-actions">{actions}</div>}
        </header>
      )}
      <div className="fo-sidebar-body">{children}</div>
    </div>
  );
}
