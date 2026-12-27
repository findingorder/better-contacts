import {
  useEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { ActivityItem, StandardLayoutProps, StatusBarItem } from "./types";
import { resolveTheme } from "./theme";

function ActivityButton({ item, active, onSelect }: { item: ActivityItem; active: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      className={`fo-activity-button${active ? " is-active" : ""}`}
      aria-label={item.label}
      aria-pressed={active}
      title={item.label}
      disabled={item.disabled}
      onClick={onSelect}
    >
      <span className="fo-activity-icon" aria-hidden="true">{item.icon}</span>
      {item.badge !== undefined && <span className="fo-activity-badge">{item.badge}</span>}
    </button>
  );
}

function StatusItems({ items = [] }: { items?: StatusBarItem[] }) {
  return items.map((item) => item.onClick ? (
    <button key={item.id} type="button" className="fo-status-item" aria-label={item.label} onClick={item.onClick}>
      {item.content}
    </button>
  ) : (
    <span key={item.id} className="fo-status-item" aria-label={item.label}>{item.content}</span>
  ));
}

export function StandardLayout({
  ariaLabel = "Application workbench",
  logo,
  logoLabel = "Home",
  activities,
  activeActivityId,
  onActivityChange,
  bottomActivities = [],
  leftSidebar,
  leftSidebarOpen = true,
  leftSidebarWidth = 240,
  onLeftSidebarWidthChange,
  tabs,
  activeTabId,
  onTabChange,
  onTabClose,
  tabActions,
  editorToolbar,
  rightSidebar,
  rightSidebarOpen = false,
  rightSidebarWidth = 300,
  onRightSidebarWidthChange,
  statusLeft,
  statusRight,
  statusLeftAlignment = "workbench",
  accentColor,
  theme = "system",
  minSidebarWidth = 180,
  maxSidebarWidth = 480,
  className = "",
  style,
}: StandardLayoutProps) {
  const resizeCleanup = useRef<(() => void) | null>(null);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const resolvedTheme = resolveTheme(theme);
  const hasRightSidebar = Boolean(rightSidebarOpen && rightSidebar);

  useEffect(() => () => resizeCleanup.current?.(), []);

  function startResize(event: ReactMouseEvent, side: "left" | "right") {
    event.preventDefault();
    const startingX = event.clientX;
    const startingWidth = side === "left" ? leftSidebarWidth : rightSidebarWidth;
    const onChange = side === "left" ? onLeftSidebarWidthChange : onRightSidebarWidthChange;
    if (!onChange) return;

    document.body.classList.add("fo-is-resizing");
    const move = (moveEvent: MouseEvent) => {
      const delta = side === "left" ? moveEvent.clientX - startingX : startingX - moveEvent.clientX;
      onChange(Math.max(minSidebarWidth, Math.min(maxSidebarWidth, startingWidth + delta)));
    };
    const stop = () => {
      document.body.classList.remove("fo-is-resizing");
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", stop);
      resizeCleanup.current = null;
    };
    resizeCleanup.current?.();
    resizeCleanup.current = stop;
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", stop);
  }

  function handleTabKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!tabs.length || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = Math.max(0, tabs.findIndex((tab) => tab.id === activeTabId));
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    onTabChange(tabs[nextIndex].id);
    document.getElementById(`fo-tab-${tabs[nextIndex].id}`)?.focus();
  }

  const layoutStyle = {
    ...resolvedTheme.style,
    ...(accentColor ? {
      "--fo-accent": accentColor,
      "--fo-focus-border": accentColor,
      "--fo-activity-active-border": accentColor,
      "--fo-activity-badge-background": accentColor,
      "--fo-tab-active-border-top": accentColor,
    } : {}),
    "--fo-left-width": leftSidebarOpen && leftSidebar ? `${leftSidebarWidth}px` : "0px",
    "--fo-right-width": rightSidebarOpen && rightSidebar ? `${rightSidebarWidth}px` : "0px",
    ...style,
  } as CSSProperties;

  return (
    <div className={`fo-workbench ${resolvedTheme.className}${hasRightSidebar ? "" : " fo-no-right-sidebar"} ${className}`.trim()} style={layoutStyle} aria-label={ariaLabel}>
      <aside className="fo-activity-bar" aria-label="Primary navigation">
        <div className="fo-logo" role="img" aria-label={logoLabel}>{logo}</div>
        <nav className="fo-activity-primary" aria-label="Views">
          {activities.map((item) => (
            <ActivityButton key={item.id} item={item} active={item.id === activeActivityId} onSelect={() => onActivityChange(item.id)} />
          ))}
        </nav>
        <nav className="fo-activity-secondary" aria-label="Application controls">
          {bottomActivities.map((item) => (
            <ActivityButton key={item.id} item={item} active={item.id === activeActivityId} onSelect={() => onActivityChange(item.id)} />
          ))}
        </nav>
      </aside>

      {leftSidebarOpen && leftSidebar && (
        <aside className="fo-left-sidebar" aria-label="Sidebar">
          {leftSidebar}
          <div className="fo-resizer fo-resizer-left" role="separator" aria-orientation="vertical" aria-label="Resize left sidebar" onMouseDown={(event) => startResize(event, "left")} />
        </aside>
      )}

      <main className="fo-editor-area">
        <div className="fo-editor-tab-row">
          <div className="fo-editor-tabs" role="tablist" aria-label="Open editors" onKeyDown={handleTabKeys}>
            {tabs.map((tab) => {
              const selected = tab.id === activeTab?.id;
              return (
                <div key={tab.id} className={`fo-editor-tab${selected ? " is-active" : ""}${tab.dirty ? " is-dirty" : ""}`}>
                  <button
                    id={`fo-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`fo-panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    className="fo-tab-select"
                    onClick={() => onTabChange(tab.id)}
                  >
                    {tab.icon && <span className="fo-tab-icon" aria-hidden="true">{tab.icon}</span>}
                    <span className="fo-tab-label">{tab.label}</span>
                  </button>
                  {tab.closeable !== false && onTabClose && (
                    <button type="button" className="fo-tab-close" aria-label={`Close ${tab.label}`} onClick={() => onTabClose(tab.id)}>
                      <span aria-hidden="true">{tab.dirty ? "●" : "×"}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {tabActions && <div className="fo-editor-tab-actions" aria-label="Editor actions">{tabActions}</div>}
        </div>
        {editorToolbar && <div className="fo-editor-toolbar">{editorToolbar}</div>}
        <section id={activeTab ? `fo-panel-${activeTab.id}` : undefined} className="fo-editor-content" role="tabpanel" aria-labelledby={activeTab ? `fo-tab-${activeTab.id}` : undefined}>
          {activeTab?.content ?? <div className="fo-empty-editor">No editor is open</div>}
        </section>
      </main>

      {hasRightSidebar && (
        <aside className="fo-right-sidebar" aria-label="Secondary sidebar">
          <div className="fo-resizer fo-resizer-right" role="separator" aria-orientation="vertical" aria-label="Resize right sidebar" onMouseDown={(event) => startResize(event, "right")} />
          {rightSidebar}
        </aside>
      )}

      <footer className="fo-status-bar" aria-label="Status bar">
        <div className={`fo-status-group${statusLeftAlignment === "editor" ? " fo-status-align-editor" : ""}`}><StatusItems items={statusLeft} /></div>
        <div className="fo-status-group"><StatusItems items={statusRight} /></div>
      </footer>
    </div>
  );
}
