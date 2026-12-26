export type DashboardTone = "safety" | "overdue" | "open" | "wait" | "done" | "count" | "count2" | "neutral";
export type LayerGroup = "community" | "irrigation" | "trees" | "snow";

export interface DashboardStripItem {
  key: string;
  value: string;
  label: string;
  tone: DashboardTone;
  href: string | null;
}

export type NeedIcon = "alert" | "cal" | "dollar" | "user" | "map" | "wrench";

export interface DashboardNeedItem {
  key: string;
  communityId: string | null;
  tone: DashboardTone;
  icon: NeedIcon;
  title: string;
  detail: string;
  action: { label: string; href: string };
}

export interface DashboardComingItem {
  communityId: string | null;
  when: string;
  whenSub: string | null;
  tone: DashboardTone;
  text: string;
  source: "Schedule" | "Work order" | "System";
  href: string | null;
}

export interface DashboardActivityItem {
  at: string;
  text: string;
  href: string | null;
}

export type DashboardScope =
  | { kind: "all" }
  | { kind: "property"; communityId: string; name: string };

export interface DashboardPerson {
  name: string;
  role: string;
  company: string | null;
  assignedCount: number | null;
}

export interface DashboardResponse {
  today: string;
  scope: DashboardScope;
  person: DashboardPerson;
  strip: DashboardStripItem[] | Record<LayerGroup, DashboardStripItem[]>;
  needs: DashboardNeedItem[];
  comingUp: DashboardComingItem[];
  activity: DashboardActivityItem[];
  layerPreference: LayerGroup | null;
}

export interface PropertyScheduleCounts {
  overdue: number;
  pastWindow: number;
  open: number;
  doneThisYear: number;
  countedTotal: number;
}

export interface DashboardProperty {
  id: string;
  name: string;
  center: [number, number] | null;
  bounds: [[number, number], [number, number]] | null;
  assetCount: number;
  layerCount: number;
  views: Record<LayerGroup, number>;
  schedule: PropertyScheduleCounts;
}

export interface DashboardPropertiesResponse {
  today: string;
  properties: DashboardProperty[];
}

export interface MapLayerMeta {
  id: string;
  communityId: string;
  layerKey: string;
  subLayerKey: string;
  displayName: string;
  color: string | null;
  strokeColor: string | null;
  strokeWeight: number | null;
  fillOpacity: number | null;
  isEnabled: boolean;
  updatedAt?: string | null;
  version?: number | string | null;
}
