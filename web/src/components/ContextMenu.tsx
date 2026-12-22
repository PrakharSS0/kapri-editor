import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ContextMenuAction {
  kind: "item";
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface ContextMenuDivider {
  kind: "divider";
}

export type ContextMenuEntry = ContextMenuAction | ContextMenuDivider;

interface ContextMenuProps {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
  ariaLabel?: string;
}

/**
 * Monochrome desktop right-click context menu clamped within the viewport bounds.
 */
export function ContextMenu({
  x,
  y,
  entries,
  onClose,
  ariaLabel = "Context menu",
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    setPos({
      left: Math.min(Math.max(pad, x), maxLeft),
      top: Math.min(Math.max(pad, y), maxTop),
    });
  }, [x, y, entries.length]);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const handleDismiss = () => onClose();

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="fixed z-50 w-52 retro-window py-1 select-none"
    >
      {entries.map((entry, idx) => {
        if (entry.kind === "divider") {
          return (
            <div
              key={`div-${idx}`}
              className="my-1 border-t border-ink-800"
            />
          );
        }

        return (
          <button
            key={entry.label}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
            className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-3 cursor-pointer disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed ${
              entry.danger
                ? "text-red-300 hover:bg-red-950/80 hover:text-red-100 disabled:hover:text-red-300"
                : "text-ink-100 hover:bg-white hover:text-black disabled:hover:text-ink-100"
            }`}
          >
            <span className="truncate">{entry.label}</span>
            {entry.shortcut && (
              <span className="font-mono text-[10px] opacity-65 shrink-0">
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
