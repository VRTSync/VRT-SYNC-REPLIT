import type { HubItem } from "../api";
const windows = new Map<string, (item: HubItem) => void>();
export function registerAction(key: string, open: (item: HubItem) => void) {
  windows.set(key, open);
}
export function registered(item: HubItem) {
  return item.actions.flatMap((a) => {
    const open = windows.get(a.key);
    return open ? [{ ...a, open: () => open(item) }] : [];
  });
}
