import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) =>
    !n.hidden && !n.closest("[hidden],[inert]") && n.getClientRects().length > 0);
}

/**
 * Moves focus in on mount and restores it to the opener on unmount. While `active`, Tab cycles
 * inside the container (including from the container itself or from outside) and focus that
 * escapes is pulled back. Returns the keydown handler (Tab + Escape).
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current;
    if (el) {
      const auto = el.querySelector<HTMLElement>("[data-autofocus]");
      (auto && !auto.closest("[hidden]") ? auto : focusables(el)[0] ?? el).focus();
    }
    return () => { if (opener && opener !== document.body && document.contains(opener)) opener.focus(); };
  }, [ref]);
  useEffect(() => {
    if (!active) return;
    const onFocusIn = (e: FocusEvent) => {
      const el = ref.current;
      if (!el || el.contains(e.target as Node)) return;
      (focusables(el)[0] ?? el).focus();
    };
    // Removing a focused mutation button can leave focus on BODY without a
    // focusin event. Escape must still close the active overlay in that case.
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onEscape);
    };
  }, [ref, active]);
  return (e: KeyboardEvent) => {
    if (!active) return;
    if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); return; }
    if (e.key !== "Tab" || !ref.current) return;
    const items = focusables(ref.current);
    e.preventDefault();
    if (!items.length) { ref.current.focus(); return; }
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = i === -1 ? (e.shiftKey ? items.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
    items[next].focus();
  };
}
