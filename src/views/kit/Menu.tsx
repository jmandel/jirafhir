// A button that opens a small menu: the header's Agent ▾ and FHIR ▾, the account menu.
import React, { useEffect, useRef, useState } from "react";
import { Popover } from "../../ui";

export interface MenuItem { label: string; hint?: string; run?: () => void; href?: string; danger?: boolean }

/** A button that opens a keyboard-navigable menu (↑ ↓ Home End, Esc closes, Tab leaves). */
/** `openSignal`: each new value opens the menu (a keyboard shortcut). */
export function MenuButton({ label, children, items, head, foot, className = "", width = 240, align = "right", openSignal }: { label: string; children: React.ReactNode; items: MenuItem[]; head?: React.ReactNode; foot?: React.ReactNode; className?: string; width?: number; align?: "left" | "right"; openSignal?: number }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (openSignal) setOpen(true); }, [openSignal]);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus()); }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = els.indexOf(document.activeElement as HTMLElement);
    const go = (k: number) => { e.preventDefault(); els[(k + els.length) % els.length]?.focus(); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(els.length - 1);
    else if (e.key === "Tab") setOpen(false);
  };
  const close = () => setOpen(false);
  return (
    <>
      <button ref={btn} type="button" className={`${className} ${open ? "open" : ""}`} onClick={() => setOpen((o) => !o)} aria-label={label} aria-haspopup="menu" aria-expanded={open}>{children}</button>
      {open && (
        <Popover anchor={btn.current} onClose={close} width={width} align={align}>
          {head}
          <div ref={menu} role="menu" aria-label={label} className="header-menu" onKeyDown={onKey}>
            {items.map((it) => {
              const body = <>{it.label}{it.hint && <span className="muted small">{it.hint}</span>}</>;
              return it.href
                ? <a key={it.label} role="menuitem" className="menu-item" href={it.href} target="_blank" rel="noreferrer" onClick={close}>{body}</a>
                : <button key={it.label} role="menuitem" className={`menu-item ${it.danger ? "danger" : ""}`} onClick={() => { close(); it.run?.(); }}>{body}</button>;
            })}
          </div>
          {foot}
        </Popover>
      )}
    </>
  );
}
