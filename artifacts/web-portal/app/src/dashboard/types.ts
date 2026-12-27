import type { Category } from "../synchub/model";
export type DashboardTone = "safety" | "overdue" | "open" | "wait" | "done" | "count" | "count2" | "neutral";
export type { LayerGroupKey as LayerGroup } from "@workspace/layer-colors";
import type { LayerGroupKey as LayerGroup } from "@workspace/layer-colors";

export interface DashboardStripItem {
  key: string;
  value: string;
  label: string;
  tone: DashboardTone;
  href: string | null;
}

export type NeedIcon = "alert" | "cal" | "dollar" | "user" | "map" | "wrench";

export interface DashboardNeedItem {
  kind: "work_order" | "schedule" | "invoice" | "system";
  itemId: string | null;
  number: number | null;
  category: Category | null;
  safety: boolean;
  propertyName: string | null;
  key: string;
  communityId: string | null;
  tone: DashboardTone;
  icon: NeedIcon;
  title: string;
  detail: string;
  action: { label: string; href: string };
}

export interface DashboardComingItem {
  propertyName: string | null;
  communityId: string | null;
  when: string;
  whenSub: string | null;
  tone: DashboardTone;
  text: string;
  source: "Schedule" | "Work order" | "System";
  href: string | null;
}

export interface NeedsGroup {
  communityId: string;
  name: string;
  total: number;
  safety: number;
  late: number;
  summary: { label: string; count: number }[];
  moreWorkOrders: number;
}

export interface ActivityGroup {
  communityId: string;
  name: string;
  unread: number;
  items: DashboardActivityItem[];
}

export interface DashboardActivityItem {
  id: string;
  unread: boolean;
  kind:
    | "new"
    | "acknowledged"
    | "price"
    | "approved"
    | "declined"
    | "done"
    | "reopened"
    | "message"
    | "moved"
    | "other";
  title: string;
  number: number | null;
  category: Category | null;
  at: string;
  text: string;
  href: string | null;
}

export type DashboardScope = { kind: "all" } | { kind: "property"; communityId: string; name: string };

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
  activityGroups: ActivityGroup[];
  needsGroups: NeedsGroup[];
  needsTotal: number;
  workUnavailable: boolean;
  crewFeaturesOff: boolean;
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
  city: string | null;
  work: { needsYou: number; safety: number; open: number; byCategory: Record<Category, number> } | null;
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
  inline?: import("geojson").FeatureCollection;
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
