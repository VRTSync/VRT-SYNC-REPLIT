import type { DashboardProperty, NeedsGroup } from "./types";

export function summaryLine(labels: NeedsGroup["summary"]) {
  return (
    labels
      .slice(0, 2)
      .map(({ label, count }) => (count > 1 ? `${label} (${count})` : label))
      .join(", ") + (labels.length > 2 ? ` +${labels.length - 2}` : "")
  );
}
export function propertyOrder(a: DashboardProperty, b: DashboardProperty) {
  return (
    Number(!!b.work?.safety) - Number(!!a.work?.safety) ||
    (b.work?.needsYou ?? 0) - (a.work?.needsYou ?? 0) ||
    (b.schedule.overdue || b.schedule.pastWindow) - (a.schedule.overdue || a.schedule.pastWindow) ||
    a.name.localeCompare(b.name)
  );
}
export function mapPicture(bounds: DashboardProperty["bounds"], token: string) {
  if (!bounds || !token) return null;
  const [[south, west], [north, east]] = bounds;
  const point = south === north && west === east;
  const viewport = point ? `${west},${south},16` : `[${west},${south},${east},${north}]`;
  return `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/static/${viewport}/400x120@2x?${point ? "" : "padding=8&"}access_token=${encodeURIComponent(token)}`;
}
