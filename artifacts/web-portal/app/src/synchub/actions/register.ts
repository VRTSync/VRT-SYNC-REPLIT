import { useSyncExternalStore } from "react";
import { registerAction } from "../item/actions";
import { changes, type ActionKey, type HubItem } from "../api";
let active: { key: ActionKey; item: HubItem } | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const useActiveAction = () => useSyncExternalStore(subscribe, () => active);
export function openAction(value: typeof active) {
  active = value;
  listeners.forEach((fn) => fn());
}
for (const key of Object.keys(changes) as ActionKey[]) registerAction(key, (item) => openAction({ key, item }));
