import type { XY } from "../data";
// History survives a reload. Scope the payload to this JS document too.
const documentId = crypto.randomUUID();
export function areaState(id: string, [lng, lat]: XY, description: string) {
  return { area: { documentId, id, location: { lng, lat }, description } };
}
export function readArea(id: string) {
  const value = history.state?.area as ReturnType<typeof areaState>["area"] | undefined;
  return value?.documentId === documentId && value.id === id ? value : undefined;
}
