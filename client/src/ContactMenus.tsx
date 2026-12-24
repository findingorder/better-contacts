import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

export type ContextMenuItem = { id: string; label: string; icon: ReactNode; danger?: boolean; disabled?: boolean; onSelect: () => void } | "separator";

/** A right-click menu at a screen position. Closes on outside click, Escape, scrolling, resizing, or losing focus. */
export function ContextMenu({ x, y, label, items, onClose }: {
  x: number;
  y: number;
  label: string;
  items: readonly ContextMenuItem[];
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    // Keep the whole menu on screen, flipping it to the other side of the pointer when needed.
    const { width, height } = menu.getBoundingClientRect();
    const left = x + width > window.innerWidth - 4 ? Math.max(4, x - width) : x;
    const top = y + height > window.innerHeight - 4 ? Math.max(4, y - height) : y;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const menu = menuRef.current;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const close = () => onCloseRef.current();
    function closeOnOutsidePointer(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) close();
    }
    function closeOnScroll(event: Event) {
      if (!menuRef.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
      document.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      // Return focus to where it was, unless a menu action already moved it somewhere else.
      const focused = document.activeElement;
      if (origin?.isConnected && (!focused || focused === document.body || menu?.contains(focused))) origin.focus({ preventScroll: true });
    };
  }, []);

  function moveFocus(step: number) {
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  }

  return <div className="contacts-context-menu" role="menu" aria-label={label} ref={menuRef} style={{ left: x, top: y }}
    onContextMenu={(event) => event.preventDefault()}
    onKeyDown={(event) => {
      if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onClose(); }
      else if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); moveFocus(-1); }
    }}>
    {items.map((item, index) => item === "separator"
      ? <div className="contacts-context-menu-separator" role="separator" key={`separator-${index}`} />
      : <button type="button" role="menuitem" key={item.id} className={item.danger ? "danger" : undefined} disabled={item.disabled}
        onClick={() => { onClose(); item.onSelect(); }}>
        <span aria-hidden="true">{item.icon}</span>{item.label}
      </button>)}
  </div>;
}

/** A modal confirmation for an action that cannot be undone from the app. */
export function ConfirmDialog({ title, message, confirmLabel, busyLabel, busy, error, onConfirm, onCancel }: {
  title: string;
  message: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog className="contacts-confirm-dialog" ref={dialogRef} aria-labelledby="contacts-confirm-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
    <h2 id="contacts-confirm-title">{title}</h2>
    <p>{message}</p>
    {error && <p className="contacts-confirm-error" role="alert">{error}</p>}
    <div className="contacts-confirm-actions">
      <button type="button" onClick={onCancel} disabled={busy} autoFocus>Cancel</button>
      <button type="button" className="danger" onClick={onConfirm} disabled={busy}>{busy ? busyLabel : confirmLabel}</button>
    </div>
  </dialog>;
}
