import type { HubEvent, HubItem, HubMessage } from "@workspace/db";
// L1e owns notification delivery. Only committed events reach this hook.
export async function onEvents(_events: HubEvent[], _item: HubItem): Promise<void> {}
export async function onMessage(_message: HubMessage, _item: HubItem): Promise<void> {}
