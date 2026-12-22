import type { HubEvent, HubItem } from "@workspace/db";
// L1e owns notification delivery. Only committed events reach this hook.
export async function onEvents(_events: HubEvent[], _item: HubItem): Promise<void> {}
