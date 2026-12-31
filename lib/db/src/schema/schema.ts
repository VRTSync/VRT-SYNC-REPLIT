import { sql, relations } from "drizzle-orm";
import { pgTable, primaryKey, pgSequence, text, varchar, integer, timestamp, date, doublePrecision, pgEnum, uniqueIndex, index, boolean, jsonb, check, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const userRoleEnum = pgEnum("user_role", ["contractor", "admin", "hoa_admin", "hoa_member", "property_manager", "map_creator", "client_admin", "contractor_manager", "commercial_viewer"]);
export const taskStatusEnum = pgEnum("task_status", ["pending", "in_progress", "completed", "submitted", "acknowledged"]);
export const taskPriorityEnum = pgEnum("task_priority", ["low", "medium", "high", "urgent"]);
export const scheduleFrequencyEnum = pgEnum("schedule_frequency", ["weekly", "monthly", "once"]);
export const scheduleRunStatusEnum = pgEnum("schedule_run_status", ["success", "failure"]);
export const exportStatusEnum = pgEnum("export_status", ["queued", "running", "complete", "failed"]);
export const serviceTypeEnum = pgEnum("service_type", ["mowing_visit", "snow_clearing", "irrigation_service", "tree_care", "landscape_service", "general_service"]);
export const serviceVisitStatusEnum = pgEnum("service_visit_status", ["scheduled", "completed", "skipped", "missed"]);
export const serviceCategoryEnum = pgEnum("service_category", ["landscape", "irrigation", "tree", "snow", "buildings", "pavement", "amenities", "site"]);
export const invoiceStatusEnum = pgEnum("invoice_status", ["draft", "submitted", "approved", "paid", "void"]);

export const organizations = pgTable("organizations", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  kind: varchar("kind").notNull().default("commercial"),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertOrganizationSchema = createInsertSchema(organizations).omit({ id: true, createdAt: true });
export const selectOrganizationSchema = createInsertSchema(organizations);
export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;

export const companyKindEnum = pgEnum("company_kind", ["contractor", "management_company"]);
export const companies = pgTable("companies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull(),
  crewFeatures: boolean("crew_features").notNull().default(false),
  crewFeaturesRequestedAt: timestamp("crew_features_requested_at"),
  crewFeaturesRequestedBy: varchar("crew_features_requested_by").references((): AnyPgColumn => users.id),
  kind: companyKindEnum("kind").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [uniqueIndex("companies_normalized_name_idx").on(table.normalizedName)]);
export const insertCompanySchema = createInsertSchema(companies).omit({ crewFeatures: true, crewFeaturesRequestedAt: true, crewFeaturesRequestedBy: true, id: true, createdAt: true });
export type Company = typeof companies.$inferSelect;

/** Keep these operations in the same order as the company seed migration. */
export function normalizeCompanyName(name: string): string {
  return name.toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/(?:^|\s+)(llc|inc|co|company|corp|corporation|ltd)\s*$/, "")
    .replace(/\s+/g, " ").trim();
}

export const users = pgTable("users", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  displayName: text("display_name").notNull(),
  role: userRoleEnum("role").notNull().default("contractor"),
  hoaCommunityId: varchar("hoa_community_id").references(() => communities.id),
  organizationId: varchar("organization_id").references(() => organizations.id, { onDelete: 'set null' }),
  companyId: varchar("company_id").references(() => companies.id, { onDelete: 'restrict' }),
  avatarUrl: text("avatar_url"),
  isActive: boolean("is_active").notNull().default(true),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  notificationPreferences: jsonb("notification_preferences"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [index("users_company_id_idx").on(table.companyId)]);

export const communities = pgTable("communities", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  approvalLimitCents: integer("approval_limit_cents").notNull().default(50000),
  /** Set by VRTSync staff, one property at a time. */
  boardMemberLimit: integer("board_member_limit").notNull().default(4),
  isMapCreatorLocked: boolean("is_map_creator_locked").notNull().default(false),
  mapCreatorLockedAt: timestamp("map_creator_locked_at"),
  mapCreatorLockedBy: varchar("map_creator_locked_by").references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  organizationId: varchar("organization_id").references(() => organizations.id, { onDelete: 'set null' }),
  code: varchar("code"),
  address: text("address"),
  city: text("city"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  check("communities_approval_limit_check", sql`${table.approvalLimitCents} >= 0`),
  check("communities_board_limit_check", sql`${table.boardMemberLimit} between 0 and 50`),
  index("communities_organization_id_idx").on(table.organizationId),
]);

export const communityMembers = pgTable("community_members", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  userId: varchar("user_id").notNull().references(() => users.id),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("community_members_community_user_idx").on(table.communityId, table.userId),
  index("community_members_user_idx").on(table.userId),
]);

export const branchGroupSets = pgTable("branch_group_sets", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("branch_group_sets_org_name_unique").on(table.organizationId, table.name),
]);

export const branchGroups = pgTable("branch_groups", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  setId: varchar("set_id").references(() => branchGroupSets.id, { onDelete: 'set null' }),
  name: text("name").notNull(),
  color: varchar("color"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const branchGroupMembers = pgTable("branch_group_members", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull().references(() => branchGroups.id, { onDelete: 'cascade' }),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  // Denormalized from branch_groups.set_id by a DB trigger — never set this
  // from application code; the trigger overwrites it on insert/update.
  setId: varchar("set_id"),
}, (table) => [
  uniqueIndex("branch_group_members_group_community_idx").on(table.groupId, table.communityId),
]);

export const insertBranchGroupSetSchema = createInsertSchema(branchGroupSets).omit({ id: true, createdAt: true });
export const selectBranchGroupSetSchema = createInsertSchema(branchGroupSets);
export type BranchGroupSet = typeof branchGroupSets.$inferSelect;
export type NewBranchGroupSet = typeof branchGroupSets.$inferInsert;

export const insertBranchGroupSchema = createInsertSchema(branchGroups).omit({ id: true, createdAt: true });
export const selectBranchGroupSchema = createInsertSchema(branchGroups);
export type BranchGroup = typeof branchGroups.$inferSelect;
export type NewBranchGroup = typeof branchGroups.$inferInsert;

export const insertBranchGroupMemberSchema = createInsertSchema(branchGroupMembers).omit({ id: true });
export const selectBranchGroupMemberSchema = createInsertSchema(branchGroupMembers);
export type BranchGroupMember = typeof branchGroupMembers.$inferSelect;
export type NewBranchGroupMember = typeof branchGroupMembers.$inferInsert;

export const tasks = pgTable("tasks", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  title: text("title").notNull(),
  description: text("description"),
  status: taskStatusEnum("status").notNull().default("pending"),
  priority: taskPriorityEnum("priority").notNull().default("medium"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  address: text("address"),
  assignedTo: varchar("assigned_to").references(() => users.id),
  contractorCompanyId: varchar("contractor_company_id").references(() => companies.id, { onDelete: "restrict" }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  startDate: timestamp("start_date"),
  dueDate: timestamp("due_date"),
  ticketType: text("ticket_type"),
  windowStart: date("window_start"),
  windowEnd: date("window_end"),
  version: integer("version").notNull().default(1),
  scheduleInstanceKey: varchar("schedule_instance_key"),
  importFingerprint: varchar("import_fingerprint"),
  origin: varchar("origin"),
  assetId: varchar("asset_id").references(() => assets.id, { onDelete: 'set null' }),
  category: varchar("category"),
  acknowledgedAt: timestamp("acknowledged_at"),
  estimateCents: integer("estimate_cents"),
  approvedAt: timestamp("approved_at"),
  approvedBy: varchar("approved_by").references(() => users.id, { onDelete: 'set null' }),
  // Client-side cancel lifecycle (populated when client cancels unacknowledged request)
  cancelledAt: timestamp("cancelled_at"),
  cancelledBy: varchar("cancelled_by").references(() => users.id, { onDelete: 'set null' }),
  cancelReason: text("cancel_reason"),
  // Client-side decline lifecycle (populated when client declines a contractor estimate)
  declinedAt: timestamp("declined_at"),
  declinedBy: varchar("declined_by").references(() => users.id, { onDelete: 'set null' }),
  declineReason: text("decline_reason"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("tasks_schedule_instance_key_idx").on(table.scheduleInstanceKey),
  index("tasks_import_fingerprint_idx").on(table.importFingerprint),
  index("tasks_community_id_idx").on(table.communityId),
  index("tasks_assigned_to_idx").on(table.assignedTo),
  index("tasks_contractor_company_id_idx").on(table.contractorCompanyId),
]);

export const taskCompletions = pgTable("task_completions", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  completedBy: varchar("completed_by").notNull().references(() => users.id),
  notes: text("notes"),
  employeeSignOffName: text("employee_sign_off_name").notNull().default(''),
  timeSpentMinutes: integer("time_spent_minutes"),
  materialsUsed: text("materials_used"),
  followUpNeeded: text("follow_up_needed"),
  completedAt: timestamp("completed_at").defaultNow().notNull(),
}, (table) => [index("task_completions_task_idx").on(table.taskId)]);

export const attachments = pgTable("attachments", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  taskCompletionId: varchar("task_completion_id").references(() => taskCompletions.id, { onDelete: 'cascade' }),
  taskId: varchar("task_id").references(() => tasks.id, { onDelete: 'cascade' }),
  assetId: varchar("asset_id").references(() => assets.id, { onDelete: 'cascade' }),
  fileRef: text("file_ref").notNull(),
  url: text("url").notNull(),
  uploadedBy: varchar("uploaded_by").notNull().references(() => users.id),
  idempotencyKey: varchar("idempotency_key").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("attachments_completion_idempotency_idx").on(table.taskCompletionId, table.idempotencyKey),
]);

export const pushTokens = pgTable("push_tokens", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  token: text("token").notNull(),
  platform: text("platform").notNull(),
  deviceId: text("device_id").notNull().default('unknown'),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("push_tokens_user_device_idx").on(table.userId, table.deviceId),
]);

export const assetTypeEnum = pgEnum("asset_type", [
  "controller", "backflow", "zone", "tree", "pet_station",
  "landscape_bed", "bluegrass_area", "native_area", "snow_area",
  "master_valve", "flow_meter", "pump", "quick_connect", "isolation_valve",
  "splice",
  "plow", "atv", "hand_shovel", "ice_melt", "slicer", "storage_area",
]);

// Data-driven asset type catalogue — replaces the hardcoded ASSET_TYPE_TEMPLATES
// and SUB_LAYER_TO_ASSET_TYPE maps that previously lived in assetSync.ts.
// The old enum above is kept (not dropped) so the column-type revert stays safe.
export const assetTypes = pgTable("asset_types", {
  key: varchar("key").primaryKey(),
  label: text("label").notNull(),
  layerKey: text("layer_key").notNull(),
  subLayerKey: text("sub_layer_key").notNull(),
  allowedGeometry: jsonb("allowed_geometry").$type<string[]>(),
  requiredKeys: jsonb("required_keys").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  optionalKeys: jsonb("optional_keys").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  color: text("color"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("asset_types_layer_sub_idx").on(table.layerKey, table.subLayerKey),
]);

export type AssetType = typeof assetTypes.$inferSelect;
export type NewAssetType = typeof assetTypes.$inferInsert;

export const assetNotes = pgTable("asset_notes", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  assetId: varchar("asset_id").notNull().references(() => assets.id, { onDelete: 'cascade' }),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  noteText: text("note_text").notNull(),
  idempotencyKey: varchar("idempotency_key").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("asset_notes_asset_idx").on(table.assetId),
  index("asset_notes_community_idx").on(table.communityId),
]);

export const geometryTypeEnum = pgEnum("geometry_type", ["point", "polygon", "line"]);

export const linkTypeEnum = pgEnum("link_type", ["asset", "pin"]);
export const templateTargetTypeEnum = pgEnum("template_target_type", ["none", "asset_type", "map_layer", "specific_asset"]);
export const templateScopeEnum = pgEnum("template_scope", ["all", "hoa", "commercial"]);

export const assets = pgTable("assets", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  assetType: varchar("asset_type").notNull().references(() => assetTypes.key, { onUpdate: "cascade" }),
  label: text("label").notNull(),
  featureRef: text("feature_ref"),
  mapLayerId: varchar("map_layer_id").references(() => mapLayers.id, { onDelete: 'cascade' }),
  geometryType: geometryTypeEnum("geometry_type"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  isArchived: boolean("is_archived").notNull().default(false),
  archivedAt: timestamp("archived_at"),
  sourceUpdatedAt: timestamp("source_updated_at"),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  createdBy: varchar("created_by").references((): AnyPgColumn => users.id),
  updatedBy: varchar("updated_by").references((): AnyPgColumn => users.id),
  version: integer("version").notNull().default(1),
  capturedAccuracyM: doublePrecision("captured_accuracy_m"),
  capturedSampleCount: integer("captured_sample_count"),
  capturedAt: timestamp("captured_at", { withTimezone: true }),
  capturedDeviceModel: text("captured_device_model"),
  capturedUnderCanopy: boolean("captured_under_canopy").default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("assets_community_type_idx").on(table.communityId, table.assetType),
  index("assets_map_layer_idx").on(table.mapLayerId),
  index("assets_community_feature_idx").on(table.communityId, table.featureRef),
  index("assets_community_type_archived_idx").on(table.communityId, table.assetType, table.isArchived),
  uniqueIndex("assets_community_layer_feature_idx").on(table.communityId, table.mapLayerId, table.featureRef),
]);

export const assetProperties = pgTable("asset_properties", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  assetId: varchar("asset_id").notNull().references(() => assets.id, { onDelete: 'cascade' }),
  key: text("key").notNull(),
  value: text("value").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("asset_properties_asset_key_idx").on(table.assetId, table.key),
]);

export const taskLinks = pgTable("task_links", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  linkType: linkTypeEnum("link_type").notNull(),
  assetId: varchar("asset_id").references(() => assets.id, { onDelete: 'cascade' }),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("task_links_task_idx").on(table.taskId),
  index("task_links_asset_idx").on(table.assetId),
]);

export const offlinePacks = pgTable("offline_packs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  packVersion: integer("pack_version").notNull().default(1),
  mbtilesRef: text("mbtiles_ref"),
  manifestRef: text("manifest_ref"),
  geojsonBundleRef: text("geojson_bundle_ref"),
  assetIndexRef: text("asset_index_ref"),
  searchIndexRef: text("search_index_ref"),
  checksum: text("checksum"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("offline_packs_community_version_idx").on(table.communityId, table.packVersion),
]);

/** The groups onboarding asks every property for. The full list is LAYER_GROUPS in @workspace/layer-colors. */
export const LAYER_KEYS = ["community", "irrigation", "snow", "trees"] as const;

export const mapLayers = pgTable("map_layers", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  layerKey: text("layer_key").notNull(),
  subLayerKey: text("sub_layer_key").notNull(),
  displayName: text("display_name").notNull(),
  sourceFormat: text("source_format").notNull().default("geojson"),
  geojsonData: text("geojson_data"),
  featureCount: integer("feature_count"),
  color: text("color"),
  strokeColor: text("stroke_color"),
  strokeWeight: integer("stroke_weight"),
  fillOpacity: text("fill_opacity"),
  isEnabled: boolean("is_enabled").notNull().default(true),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("map_layers_community_layer_idx").on(table.communityId, table.layerKey),
  uniqueIndex("map_layers_community_layer_sub_idx").on(table.communityId, table.layerKey, table.subLayerKey),
]);

export const taskTemplates = pgTable("task_templates", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  priority: taskPriorityEnum("priority").notNull().default("medium"),
  defaultStatus: taskStatusEnum("default_status").notNull().default("pending"),
  dueDaysOffset: integer("due_days_offset"),
  targetType: templateTargetTypeEnum("target_type").notNull().default("none"),
  targetAssetType: text("target_asset_type"),
  targetMapLayerId: varchar("target_map_layer_id").references(() => mapLayers.id, { onDelete: 'set null' }),
  targetAssetId: varchar("target_asset_id").references(() => assets.id, { onDelete: 'set null' }),
  requireSignOffName: boolean("require_sign_off_name").notNull().default(true),
  allowPhotos: boolean("allow_photos").notNull().default(true),
  scope: templateScopeEnum("scope").notNull().default("all"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const templateRuns = pgTable("template_runs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  templateId: varchar("template_id").notNull().references(() => taskTemplates.id, { onDelete: 'cascade' }),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  runAt: timestamp("run_at").defaultNow().notNull(),
  taskCountCreated: integer("task_count_created").notNull().default(0),
  assignmentUserId: varchar("assignment_user_id").references(() => users.id),
});

export const taskSchedules = pgTable("task_schedules", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  templateId: varchar("template_id").notNull().references(() => taskTemplates.id, { onDelete: 'cascade' }),
  frequency: scheduleFrequencyEnum("frequency").notNull().default("weekly"),
  daysOfWeek: text("days_of_week"),
  dayOfMonth: integer("day_of_month"),
  timezone: text("timezone").notNull().default("America/Denver"),
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date"),
  nextRunAt: timestamp("next_run_at"),
  assignToUserId: varchar("assign_to_user_id").references(() => users.id),
  isEnabled: boolean("is_enabled").notNull().default(true),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const scheduleRuns = pgTable("schedule_runs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  scheduleId: varchar("schedule_id").notNull().references(() => taskSchedules.id, { onDelete: 'cascade' }),
  runAt: timestamp("run_at").defaultNow().notNull(),
  windowStart: timestamp("window_start").notNull(),
  windowEnd: timestamp("window_end").notNull(),
  createdCount: integer("created_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  status: scheduleRunStatusEnum("status").notNull().default("success"),
  errorMessage: text("error_message"),
});

export const scheduleRunItems = pgTable("schedule_run_items", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => scheduleRuns.id, { onDelete: 'cascade' }),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: 'cascade' }),
});

export const exportJobs = pgTable("exports", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  type: text("type").notNull().default("proof_of_work"),
  status: exportStatusEnum("status").notNull().default("queued"),
  filters: jsonb("filters"),
  pdfFileRef: text("pdf_file_ref"),
  photosZipRef: text("photos_zip_ref"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
  errorMessage: text("error_message"),
}, (table) => [
  index("exports_community_created_idx").on(table.communityId, table.createdAt),
]);

export const serviceSchedules = pgTable("service_schedules", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  serviceType: serviceTypeEnum("service_type").notNull().default("mowing_visit"),
  dayOfWeek: integer("day_of_week").notNull(),
  seasonStart: date("season_start"),
  seasonEnd: date("season_end"),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const serviceVisits = pgTable("service_visits", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  scheduleId: varchar("schedule_id").notNull().references(() => serviceSchedules.id, { onDelete: 'cascade' }),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  serviceDate: date("service_date").notNull(),
  completedAt: timestamp("completed_at"),
  completedBy: varchar("completed_by").references(() => users.id),
  employeeSignOffName: text("employee_sign_off_name").notNull().default(''),
  notes: text("notes"),
  status: serviceVisitStatusEnum("status").notNull().default("scheduled"),
  skipReason: text("skip_reason"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("service_visits_schedule_date_idx").on(table.scheduleId, table.serviceDate),
  index("service_visits_community_date_idx").on(table.communityId, table.serviceDate),
]);

export const exportsRelations = relations(exportJobs, ({ one }) => ({
  community: one(communities, { fields: [exportJobs.communityId], references: [communities.id] }),
  creator: one(users, { fields: [exportJobs.createdBy], references: [users.id] }),
}));

export const serviceSchedulesRelations = relations(serviceSchedules, ({ one, many }) => ({
  community: one(communities, { fields: [serviceSchedules.communityId], references: [communities.id] }),
  visits: many(serviceVisits),
}));

export const serviceVisitsRelations = relations(serviceVisits, ({ one }) => ({
  schedule: one(serviceSchedules, { fields: [serviceVisits.scheduleId], references: [serviceSchedules.id] }),
  community: one(communities, { fields: [serviceVisits.communityId], references: [communities.id] }),
  completedByUser: one(users, { fields: [serviceVisits.completedBy], references: [users.id] }),
}));

export const pushTokensRelations = relations(pushTokens, ({ one }) => ({
  user: one(users, { fields: [pushTokens.userId], references: [users.id] }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  company: one(companies, { fields: [users.companyId], references: [companies.id] }),
  organization: one(organizations, { fields: [users.organizationId], references: [organizations.id] }),
  communityMembers: many(communityMembers),
  assignedTasks: many(tasks, { relationName: "assignedTasks" }),
  createdTasks: many(tasks, { relationName: "createdTasks" }),
  completions: many(taskCompletions),
  uploadedAttachments: many(attachments),
  pushTokens: many(pushTokens),
  createdAssets: many(assets, { relationName: "createdAssets" }),
  updatedAssets: many(assets, { relationName: "updatedAssets" }),
}));

export const companiesRelations = relations(companies, ({ many }) => ({
  users: many(users),
}));

export const offlinePacksRelations = relations(offlinePacks, ({ one }) => ({
  community: one(communities, { fields: [offlinePacks.communityId], references: [communities.id] }),
}));

export const organizationsRelations = relations(organizations, ({ many }) => ({
  communities: many(communities),
  users: many(users),
  branchGroups: many(branchGroups),
  branchGroupSets: many(branchGroupSets),
}));

export const branchGroupSetsRelations = relations(branchGroupSets, ({ one, many }) => ({
  organization: one(organizations, { fields: [branchGroupSets.organizationId], references: [organizations.id] }),
  groups: many(branchGroups),
}));

export const branchGroupsRelations = relations(branchGroups, ({ one, many }) => ({
  organization: one(organizations, { fields: [branchGroups.organizationId], references: [organizations.id] }),
  set: one(branchGroupSets, { fields: [branchGroups.setId], references: [branchGroupSets.id] }),
  members: many(branchGroupMembers),
}));

export const branchGroupMembersRelations = relations(branchGroupMembers, ({ one }) => ({
  group: one(branchGroups, { fields: [branchGroupMembers.groupId], references: [branchGroups.id] }),
  community: one(communities, { fields: [branchGroupMembers.communityId], references: [communities.id] }),
}));

export const communitiesRelations = relations(communities, ({ one, many }) => ({
  organization: one(organizations, { fields: [communities.organizationId], references: [organizations.id] }),
  members: many(communityMembers),
  tasks: many(tasks),
  assets: many(assets),
  mapLayers: many(mapLayers),
  offlinePacks: many(offlinePacks),
  branchGroupMembers: many(branchGroupMembers),
}));

export const communityMembersRelations = relations(communityMembers, ({ one }) => ({
  community: one(communities, { fields: [communityMembers.communityId], references: [communities.id] }),
  user: one(users, { fields: [communityMembers.userId], references: [users.id] }),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  community: one(communities, { fields: [tasks.communityId], references: [communities.id] }),
  assignee: one(users, { fields: [tasks.assignedTo], references: [users.id], relationName: "assignedTasks" }),
  creator: one(users, { fields: [tasks.createdBy], references: [users.id], relationName: "createdTasks" }),
  completions: many(taskCompletions),
  taskLinks: many(taskLinks),
  comments: many(taskComments),
}));

export const taskCompletionsRelations = relations(taskCompletions, ({ one, many }) => ({
  task: one(tasks, { fields: [taskCompletions.taskId], references: [tasks.id] }),
  completedByUser: one(users, { fields: [taskCompletions.completedBy], references: [users.id] }),
  attachments: many(attachments),
}));

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  taskCompletion: one(taskCompletions, { fields: [attachments.taskCompletionId], references: [taskCompletions.id] }),
  task: one(tasks, { fields: [attachments.taskId], references: [tasks.id] }),
  uploader: one(users, { fields: [attachments.uploadedBy], references: [users.id] }),
}));

export const assetsRelations = relations(assets, ({ one, many }) => ({
  community: one(communities, { fields: [assets.communityId], references: [communities.id] }),
  mapLayer: one(mapLayers, { fields: [assets.mapLayerId], references: [mapLayers.id] }),
  createdByUser: one(users, { fields: [assets.createdBy], references: [users.id], relationName: "createdAssets" }),
  updatedByUser: one(users, { fields: [assets.updatedBy], references: [users.id], relationName: "updatedAssets" }),
  properties: many(assetProperties),
  taskLinks: many(taskLinks),
}));

export const assetPropertiesRelations = relations(assetProperties, ({ one }) => ({
  asset: one(assets, { fields: [assetProperties.assetId], references: [assets.id] }),
}));

export const assetNotesRelations = relations(assetNotes, ({ one }) => ({
  asset: one(assets, { fields: [assetNotes.assetId], references: [assets.id] }),
  community: one(communities, { fields: [assetNotes.communityId], references: [communities.id] }),
  creator: one(users, { fields: [assetNotes.createdBy], references: [users.id] }),
}));

export const assetAttachments = pgTable("asset_attachments", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  assetId: varchar("asset_id").notNull().references(() => assets.id, { onDelete: 'cascade' }),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  fileRef: text("file_ref").notNull(),
  url: text("url").notNull(),
  uploadedBy: varchar("uploaded_by").notNull().references(() => users.id),
  idempotencyKey: varchar("idempotency_key").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("asset_attachments_asset_idempotency_idx").on(table.assetId, table.idempotencyKey),
  index("asset_attachments_asset_idx").on(table.assetId),
  index("asset_attachments_community_idx").on(table.communityId),
]);

export const assetAttachmentsRelations = relations(assetAttachments, ({ one }) => ({
  asset: one(assets, { fields: [assetAttachments.assetId], references: [assets.id] }),
  community: one(communities, { fields: [assetAttachments.communityId], references: [communities.id] }),
  uploader: one(users, { fields: [assetAttachments.uploadedBy], references: [users.id] }),
}));

export type AssetAttachment = typeof assetAttachments.$inferSelect;
export type InsertAssetAttachment = typeof assetAttachments.$inferInsert;

// ── Task Comments ─────────────────────────────────────────────────────────────
// Shared comment thread for tasks across all product tiers (HOA requests,
// contractor tasks, commercial work orders).  Named task_comments deliberately
// so the same table serves all contexts without renaming.
export const taskComments = pgTable("task_comments", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  authorUserId: varchar("author_user_id").notNull().references(() => users.id),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("task_comments_task_id_idx").on(table.taskId),
  index("task_comments_created_at_idx").on(table.createdAt),
]);

export const taskCommentsRelations = relations(taskComments, ({ one }) => ({
  task: one(tasks, { fields: [taskComments.taskId], references: [tasks.id] }),
  author: one(users, { fields: [taskComments.authorUserId], references: [users.id] }),
}));

export type TaskComment = typeof taskComments.$inferSelect;
export type InsertTaskComment = typeof taskComments.$inferInsert;

export const taskLinksRelations = relations(taskLinks, ({ one }) => ({
  task: one(tasks, { fields: [taskLinks.taskId], references: [tasks.id] }),
  asset: one(assets, { fields: [taskLinks.assetId], references: [assets.id] }),
}));

export const mapLayersRelations = relations(mapLayers, ({ one, many }) => ({
  community: one(communities, { fields: [mapLayers.communityId], references: [communities.id] }),
  assets: many(assets),
}));

export const CONTACT_TYPES = [
  'HOA Board', 'Property Management', 'Contractor', 'Vendor',
  'City/Municipality', 'Emergency', 'Other',
] as const;

export const contacts = pgTable("contacts", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  name: text("name").notNull(),
  title: text("title"),
  company: text("company"),
  phone: text("phone"),
  email: text("email"),
  contactType: text("contact_type").notNull().default("Other"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("contacts_community_idx").on(table.communityId),
  index("contacts_type_idx").on(table.contactType),
]);

export const contactsRelations = relations(contacts, ({ one }) => ({
  community: one(communities, { fields: [contacts.communityId], references: [communities.id] }),
}));

export type Contact = typeof contacts.$inferSelect;
export type InsertContact = typeof contacts.$inferInsert;

const contactText = (max: number) => z.string().trim().max(max).nullable().optional();
export const insertContactSchema = z.object({
  communityId: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  title: contactText(200),
  company: contactText(200),
  phone: contactText(200),
  email: contactText(320),
  contactType: z.enum(CONTACT_TYPES).default('Other'),
  notes: contactText(5000),
});

export const updateContactSchema = insertContactSchema.extend({ contactType: z.enum(CONTACT_TYPES) }).partial();

export const publicRegisterSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  displayName: true,
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  displayName: true,
  role: true,
  hoaCommunityId: true,
});

export const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export const insertCommunitySchema = createInsertSchema(communities).pick({
  name: true,
  description: true,
});

export const insertTaskSchema = createInsertSchema(tasks).pick({
  communityId: true,
  title: true,
  description: true,
  priority: true,
  latitude: true,
  longitude: true,
  address: true,
  assignedTo: true,
  contractorCompanyId: true,
  startDate: true,
  dueDate: true,
  ticketType: true,
  windowStart: true,
  windowEnd: true,
  origin: true,
  assetId: true,
  category: true,
});

// z.object strips unknown keys for compatibility with installed clients.
export const updateTaskManagerSchema = z.object({
  contractorCompanyId: z.string().nullable().optional(),
  title: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  ticketType: z.string().nullable().optional(),
  priority: z.enum(taskPriorityEnum.enumValues).optional(),
  assignedTo: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  windowStart: z.string().nullable().optional(),
  windowEnd: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  status: z.enum(taskStatusEnum.enumValues).optional(),
});

export const updateTaskFieldSchema = z.object({
  status: z.enum(["pending", "in_progress", "acknowledged"]).optional(),
});

export const createHoaRequestSchema = z.object({
  title: z.string().min(1, "Title is required"),
  description: z.string().min(1, "Description is required"),
  priority: z.enum(["General", "Urgent"]),
  category: z.enum(["Irrigation", "Landscape", "Snow", "Other"]).optional(),
  assetId: z.string().optional(),
  assignedTo: z.string().optional(),
  pinLat: z.number().min(-90).max(90).optional(),
  pinLng: z.number().min(-180).max(180).optional(),
});

export const completeTaskSchema = z.object({
  notes: z.string().optional(),
  employeeSignOffName: z.string().min(1, "Sign-off name is required"),
  timeSpentMinutes: z.number().int().positive().optional(),
  materialsUsed: z.string().optional(),
  followUpNeeded: z.string().optional(),
  version: z.number(),
});

export const registerPushTokenSchema = z.object({
  token: z.string().min(1),
  platform: z.enum(["ios", "android", "web"]),
  deviceId: z.string().min(1),
});

export const ASSET_TYPES = [
  "controller", "backflow", "zone", "tree", "pet_station",
  "landscape_bed", "bluegrass_area", "native_area", "snow_area",
] as const;

export const insertAssetSchema = z.object({
  communityId: z.string().min(1),
  assetType: z.string().min(1),
  label: z.string().min(1),
  featureRef: z.string().optional(),
  mapLayerId: z.string().optional(),
  geometryType: z.preprocess(
    v => (typeof v === 'string' ? v.toLowerCase() : v),
    z.enum(["point", "polygon", "line"]).optional()
  ),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  tags: z.array(z.string()).optional(),
  capturedAccuracyM: z.number().nullable().optional(),
  capturedSampleCount: z.number().int().nullable().optional(),
  capturedAt: z.string().nullable().optional(),
  capturedDeviceModel: z.string().nullable().optional(),
  capturedUnderCanopy: z.boolean().optional(),
});

export const updateAssetSchema = z.object({
  label: z.string().min(1).optional(),
  featureRef: z.string().nullable().optional(),
  geometryType: z.enum(["point", "polygon", "line"]).nullable().optional(),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  tags: z.array(z.string()).optional(),
  isArchived: z.boolean().optional(),
  version: z.number(),
  capturedAccuracyM: z.number().nullable().optional(),
  capturedSampleCount: z.number().int().nullable().optional(),
  capturedAt: z.string().nullable().optional(),
  capturedDeviceModel: z.string().nullable().optional(),
  capturedUnderCanopy: z.boolean().optional(),
});

export const upsertAssetPropertiesSchema = z.object({
  properties: z.array(z.object({
    key: z.string().min(1),
    value: z.string(),
  })),
});

export const setTaskLinkSchema = z.object({
  linkType: z.enum(["asset", "pin"]),
  assetId: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  version: z.number(),
});

export const insertMapLayerSchema = z.object({
  communityId: z.string().min(1),
  layerKey: z.string().min(1),
  subLayerKey: z.string().min(1),
  displayName: z.string().min(1),
  sourceFormat: z.enum(["geojson", "kml"]).default("geojson"),
  geojsonData: z.string().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});

export const updateMapLayerSchema = z.object({
  displayName: z.string().min(1).optional(),
  sourceFormat: z.enum(["geojson", "kml"]).optional(),
  geojsonData: z.string().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  strokeColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  strokeWeight: z.number().int().min(1).max(10).optional(),
  fillOpacity: z.string().refine(v => { const n = parseFloat(v); return !isNaN(n) && n >= 0 && n <= 1; }, { message: 'fillOpacity must be a number between 0 and 1' }).optional(),
  isEnabled: z.boolean().optional(),
  version: z.number(),
});

export const insertOfflinePackSchema = z.object({
  communityId: z.string().min(1),
  packVersion: z.number().int().positive().optional(),
  mbtilesRef: z.string().optional(),
  manifestRef: z.string().optional(),
  geojsonBundleRef: z.string().optional(),
  assetIndexRef: z.string().optional(),
  checksum: z.string().optional(),
});

export const insertTaskTemplateSchema = z.object({
  name: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  defaultStatus: z.enum(["pending", "in_progress", "completed"]).default("pending"),
  dueDaysOffset: z.number().int().nullable().optional(),
  targetType: z.enum(["none", "asset_type", "map_layer", "specific_asset"]).default("none"),
  targetAssetType: z.string().nullable().optional(),
  targetMapLayerId: z.string().nullable().optional(),
  targetAssetId: z.string().nullable().optional(),
  requireSignOffName: z.boolean().default(true),
  allowPhotos: z.boolean().default(true),
  scope: z.enum(["all", "hoa", "commercial"]).default("all"),
});

export const generateFromTemplateSchema = z.object({
  communityId: z.string().min(1),
  dueDate: z.string().optional(),
  assignToUserId: z.string().optional(),
  limit: z.number().int().positive().optional(),
  includeArchivedAssets: z.boolean().default(false),
});

export const insertTaskScheduleSchema = z.object({
  communityId: z.string().min(1),
  templateId: z.string().min(1),
  frequency: z.enum(["weekly", "monthly", "once"]).default("weekly"),
  daysOfWeek: z.string().nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  timezone: z.string().default("America/Denver"),
  startDate: z.string().min(1),
  endDate: z.string().nullable().optional(),
  assignToUserId: z.string().nullable().optional(),
  isEnabled: z.boolean().default(true),
});

export const insertServiceScheduleSchema = z.object({
  communityId: z.string().min(1),
  serviceType: z.enum(["mowing_visit", "snow_clearing", "irrigation_service", "tree_care", "landscape_service", "general_service"]).default("mowing_visit"),
  dayOfWeek: z.number().int().min(0).max(6),
  seasonStart: z.string().nullable().optional(),
  seasonEnd: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  isActive: z.boolean().default(true),
});

export const updateServiceScheduleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  seasonStart: z.string().nullable().optional(),
  seasonEnd: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export const logServiceVisitSchema = z.object({
  serviceDate: z.string().min(1),
  employeeSignOffName: z.string().default(''),
  notes: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  status: z.enum(["scheduled", "completed", "skipped", "missed"]).optional(),
  skipReason: z.string().nullable().optional(),
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type Community = typeof communities.$inferSelect;
export type CommunityMember = typeof communityMembers.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type TaskCompletion = typeof taskCompletions.$inferSelect;
export type Attachment = typeof attachments.$inferSelect;
export type PushToken = typeof pushTokens.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type AssetProperty = typeof assetProperties.$inferSelect;
export type TaskLink = typeof taskLinks.$inferSelect;
// The nullable feature-count cache is internal; keep existing layer contracts.
export type MapLayer = Omit<typeof mapLayers.$inferSelect, "featureCount">;
export type OfflinePack = typeof offlinePacks.$inferSelect;
export type TaskTemplate = typeof taskTemplates.$inferSelect;
export type TemplateRun = typeof templateRuns.$inferSelect;
export type TaskSchedule = typeof taskSchedules.$inferSelect;
export type ScheduleRun = typeof scheduleRuns.$inferSelect;
export type ScheduleRunItem = typeof scheduleRunItems.$inferSelect;
export type Export = typeof exportJobs.$inferSelect;
export type ServiceSchedule = typeof serviceSchedules.$inferSelect;
export type ServiceVisit = typeof serviceVisits.$inferSelect;
export type AssetNote = typeof assetNotes.$inferSelect;

export const supportNumber = pgSequence("support_number", { startWith: 1 });
export const supportRequests = pgTable(
  "support_requests",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    number: integer("number")
      .notNull()
      .unique()
      .default(sql`nextval('support_number')`),
    source: text("source").notNull(),
    userId: varchar("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    communityId: varchar("community_id").references(() => communities.id, {
      onDelete: "set null",
    }),
    contactName: text("contact_name"),
    contactUsername: text("contact_username"),
    contactReach: text("contact_reach"),
    contactCommunity: text("contact_community"),
    subject: text("subject").notNull(),
    page: text("page"),
    status: text("status").notNull().default("new"),
    customerSeenAt: timestamp("customer_seen_at"),
    solvedAt: timestamp("solved_at"),
    solvedBy: varchar("solved_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("support_source", sql`${t.source} in ('app','sign_in')`),
    check(
      "support_status",
      sql`${t.status} in ('new','working','waiting','solved')`,
    ),
    check("support_subject", sql`length(${t.subject}) between 1 and 120`),
    check("support_page", sql`length(${t.page}) <= 200`),
    index("support_queue_idx").on(t.status, t.updatedAt),
    index("support_owner_idx").on(t.userId),
  ],
);
export const supportMessages = pgTable(
  "support_messages",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    requestId: varchar("request_id")
      .notNull()
      .references(() => supportRequests.id, { onDelete: "cascade" }),
    authorUserId: varchar("author_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    fromStaff: boolean("from_staff").notNull(),
    internal: boolean("internal").notNull().default(false),
    body: text("body").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("support_private", sql`not ${t.internal} or ${t.fromStaff}`),
    check("support_body", sql`length(${t.body}) between 1 and 4000`),
    index("support_thread_idx").on(t.requestId, t.createdAt),
  ],
);

export const notifications = pgTable("notifications", {
  supportRequestId: varchar("support_request_id").references(() => supportRequests.id, { onDelete: "set null" }),
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  recipientUserId: varchar("recipient_user_id").notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: varchar("type").notNull(),
  title: varchar("title").notNull(),
  body: text("body").notNull(),
  relatedTaskId: varchar("related_task_id").references(() => tasks.id, { onDelete: 'set null' }),
  hubItemId: varchar("hub_item_id").references((): AnyPgColumn => hubItems.id, { onDelete: 'set null' }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  readAt: timestamp("read_at"),
}, (table) => [
  index("notifications_recipient_idx").on(table.recipientUserId),
  index("notifications_created_at_idx").on(table.createdAt),
  index("notifications_hub_item_id_idx").on(table.hubItemId),
]);

export type Notification = typeof notifications.$inferSelect;

export const insertAssetNoteSchema = z.object({
  noteText: z.string().min(1, "Note text is required"),
  idempotencyKey: z.string().optional(),
});

export const driveFolders = pgTable("drive_folders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  parentId: varchar("parent_id").references((): AnyPgColumn => driveFolders.id, { onDelete: 'set null' }),
  name: text("name").notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const driveFiles = pgTable("drive_files", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  folderId: varchar("folder_id").references(() => driveFolders.id, { onDelete: 'set null' }),
  name: text("name").notNull(),
  fileRef: text("file_ref").notNull(),
  mimeType: text("mime_type"),
  sizeBytes: integer("size_bytes"),
  uploadedBy: varchar("uploaded_by").notNull().references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type DriveFolder = typeof driveFolders.$inferSelect;
export type DriveFile = typeof driveFiles.$inferSelect;

export const invoices = pgTable("invoices", {
  contractorCompanyId: varchar("contractor_company_id").references(() => companies.id, { onDelete: "restrict" }),
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  contractor: text("contractor").notNull(),
  completionDate: date("completion_date").notNull(),
  serviceType: text("service_type").notNull(),
  /** Null when nobody entered an amount. */
  cost: doublePrecision("cost"),
  notes: text("notes"),
  /** What it was for, and the kind of work. Older rows only have a service type. */
  title: text("title"),
  category: serviceCategoryEnum("category"),
  wholeProperty: boolean("whole_property").notNull().default(false),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  pdfObjectKey: text("pdf_object_key"),
  pdfName: text("pdf_name"),
  attachmentLabel: text("attachment_label"),
  attachmentLayerId: varchar("attachment_layer_id").references(() => mapLayers.id, { onDelete: 'set null' }),
  status: invoiceStatusEnum("status"),
  invoiceNumber: varchar("invoice_number"),
  dueDate: date("due_date"),
  paidAt: timestamp("paid_at"),
  // Import idempotency: reference_number + invoice_number + community_id + completion_date
  // is the four-column unique key enforced by invoices_source_line_unique_idx (partial).
  referenceNumber: varchar("reference_number"),
  // Batch marker — mirrors tasks.origin so a bad import batch can be deleted
  // by one predicate from both tables with no orphans.
  source: varchar("source"),
  sourceBatch: varchar("source_batch"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("invoices_community_idx").on(table.communityId),
  index("invoices_contractor_company_id_idx").on(table.contractorCompanyId),
  index("invoices_completion_date_idx").on(table.completionDate),
  index("invoices_status_idx").on(table.status),
  index("invoices_source_batch_idx").on(table.sourceBatch),
]);

export type Invoice = typeof invoices.$inferSelect;

export const insertInvoiceSchema = z.object({
  contractorCompanyId: z.string().nullable().optional(),
  communityId: z.string().min(1),
  contractor: z.string().min(1, "Contractor name is required"),
  completionDate: z.string().min(1, "Completion date is required"),
  serviceType: z.string().min(1, "Service type is required"),
  cost: z.number().min(0, "Cost must be non-negative"),
  notes: z.string().optional().nullable(),
  pdfObjectKey: z.string().optional().nullable(),
  attachmentLabel: z.string().optional().nullable(),
  attachmentLayerId: z.string().optional().nullable(),
  status: z.enum(["draft", "submitted", "approved", "paid", "void"]).optional().nullable(),
  invoiceNumber: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  paidAt: z.string().optional().nullable(),
  referenceNumber: z.string().optional().nullable(),
  source: z.string().optional().nullable(),
  sourceBatch: z.string().optional().nullable(),
});

export const updateInvoiceSchema = z.object({
  contractorCompanyId: z.string().nullable().optional(),
  contractor: z.string().min(1).optional(),
  completionDate: z.string().min(1).optional(),
  serviceType: z.string().min(1).optional(),
  cost: z.number().min(0).optional(),
  notes: z.string().optional().nullable(),
  pdfObjectKey: z.string().optional().nullable(),
  attachmentLabel: z.string().optional().nullable(),
  attachmentLayerId: z.string().optional().nullable(),
  status: z.enum(["draft", "submitted", "approved", "paid", "void"]).optional().nullable(),
  invoiceNumber: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  paidAt: z.string().optional().nullable(),
  referenceNumber: z.string().optional().nullable(),
  source: z.string().optional().nullable(),
  sourceBatch: z.string().optional().nullable(),
});

/** The map items an invoice was for. */
export const invoiceAssets = pgTable("invoice_assets", {
  invoiceId: varchar("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  assetId: varchar("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
}, t => [primaryKey({ columns: [t.invoiceId, t.assetId] }), index("invoice_assets_asset_idx").on(t.assetId)]);

/** Water meters. VRTSync staff add them by entering a bill. */
export const waterMeters = pgTable("water_meters", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  name: text("name").notNull(),
  /** What its bills count in: gal, kgal or ccf. */
  unit: varchar("unit").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("water_meters_number_idx").on(t.communityId, sql`lower(${t.number})`), check("water_meters_unit_check", sql`${t.unit} in ('gal','kgal','ccf')`)]);
/** One bill for one meter. Both dates are on the bill. A bill may start on the day the last one ended. */
export const waterBills = pgTable("water_bills", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  meterId: varchar("meter_id").notNull().references(() => waterMeters.id, { onDelete: "cascade" }),
  startOn: date("start_on").notNull(),
  endOn: date("end_on").notNull(),
  gallons: doublePrecision("gallons").notNull(),
  costCents: integer("cost_cents"),
  source: text("source").notNull(),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [index("water_bills_meter_idx").on(t.meterId, t.endOn), check("water_bills_dates_check", sql`${t.endOn} >= ${t.startOn}`), check("water_bills_amounts_check", sql`${t.gallons} >= 0 and (${t.costCents} is null or ${t.costCents} >= 0)`)]);
/** What came of an unusual month: a note from staff, or the work order that checked it. */
export const waterNotes = pgTable("water_notes", {
  meterId: varchar("meter_id").notNull().references(() => waterMeters.id, { onDelete: "cascade" }),
  /** 2026-07 */
  month: varchar("month").notNull(),
  text: text("text"),
  itemId: varchar("item_id").references((): AnyPgColumn => hubItems.id, { onDelete: "set null" }),
  updatedBy: varchar("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, t => [primaryKey({ columns: [t.meterId, t.month] }), index("water_notes_item_idx").on(t.itemId), check("water_notes_month_check", sql`${t.month} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`)]);

export const invoicesRelations = relations(invoices, ({ one }) => ({
  community: one(communities, { fields: [invoices.communityId], references: [communities.id] }),
  attachmentLayer: one(mapLayers, { fields: [invoices.attachmentLayerId], references: [mapLayers.id] }),
}));

export const contracts = pgTable("contracts", {
  extraContractorReason: text("extra_contractor_reason"),
  contractorCompanyId: varchar("contractor_company_id").references(() => companies.id, { onDelete: "restrict" }),
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: 'cascade' }),
  contractorUserId: varchar("contractor_user_id").references(() => users.id),
  contractType: text("contract_type").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  servicesIncluded: jsonb("services_included").notNull().default(sql`'[]'::jsonb`),
  pdfObjectKey: text("pdf_object_key"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("contracts_community_idx").on(table.communityId),
  index("contracts_contractor_idx").on(table.contractorUserId),
  index("contracts_contractor_company_id_idx").on(table.contractorCompanyId),
]);

export type Contract = typeof contracts.$inferSelect;

export const contractsRelations = relations(contracts, ({ one }) => ({
  community: one(communities, { fields: [contracts.communityId], references: [communities.id] }),
  contractorUser: one(users, { fields: [contracts.contractorUserId], references: [users.id] }),
}));

export const insertContractSchema = z.object({
  communityId: z.string().min(1, "Community is required"),
  contractorUserId: z.string().min(1, "Contractor is required").optional(),
  contractorCompanyId: z.string().min(1).optional(),
  contractType: z.string().min(1, "Contract type is required"),
  startDate: z.string().min(1, "Start date is required"),
  endDate: z.string().min(1, "End date is required"),
  servicesIncluded: z.array(z.string()).default([]),
  pdfObjectKey: z.string().optional().nullable(),
  isActive: z.boolean().default(true),
}).refine(data => !!data.contractorUserId || !!data.contractorCompanyId, "Contractor user or company is required");

export const updateContractSchema = z.object({
  contractorUserId: z.string().min(1).optional(),
  contractorCompanyId: z.string().min(1).optional(),
  contractType: z.string().min(1).optional(),
  startDate: z.string().min(1).optional(),
  endDate: z.string().min(1).optional(),
  servicesIncluded: z.array(z.string()).optional(),
  pdfObjectKey: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
});

export const contractServiceKindEnum = pgEnum("contract_service_kind", ["counted", "repeating", "as_needed", "on_request"]);

export const contractServices = pgTable("contract_services", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  contractId: varchar("contract_id").notNull().references(() => contracts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  category: serviceCategoryEnum("category").notNull(),
  kind: contractServiceKindEnum("kind").notNull(),
  includedText: text("included_text"),
  cadenceText: text("cadence_text"),
  covers: jsonb("covers").$type<string[]>().notNull().default([]),
  photoRequired: boolean("photo_required").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [
  index("contract_services_contract_sort_idx").on(t.contractId, t.sortOrder),
  check("contract_services_name_length", sql`length(${t.name}) BETWEEN 1 AND 120`),
  check("contract_services_description_length", sql`length(${t.description}) <= 500`),
  check("contract_services_included_length", sql`length(${t.includedText}) <= 60`),
  check("contract_services_cadence_length", sql`length(${t.cadenceText}) <= 160`),
]);

export const contractServiceWindows = pgTable("contract_service_windows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  serviceId: varchar("service_id").notNull().references(() => contractServices.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [
  check("contract_service_windows_dates", sql`${t.startDate} <= ${t.endDate}`),
  check("contract_service_windows_seq", sql`${t.seq} > 0`),
  uniqueIndex("contract_service_windows_active_seq_idx").on(t.serviceId, t.seq).where(sql`${t.archivedAt} IS NULL`),
  index("contract_service_windows_dates_idx").on(t.startDate, t.endDate),
]);

export const contractServiceCompletions = pgTable("contract_service_completions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  windowId: varchar("window_id").notNull().references(() => contractServiceWindows.id, { onDelete: "restrict" }),
  completedOn: date("completed_on").notNull(),
  completedBy: varchar("completed_by").notNull().references(() => users.id),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  undoneAt: timestamp("undone_at"),
  undoneBy: varchar("undone_by").references(() => users.id),
}, t => [
  uniqueIndex("contract_service_completions_live_idx").on(t.windowId).where(sql`${t.undoneAt} IS NULL`),
  index("contract_service_completions_window_idx").on(t.windowId),
  check("contract_service_completions_note_length", sql`length(${t.note}) <= 1000`),
]);

export const contractCompletionPhotos = pgTable("contract_completion_photos", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  completionId: varchar("completion_id").notNull().references(() => contractServiceCompletions.id, { onDelete: "cascade" }),
  objectPath: text("object_path").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  uploadedBy: varchar("uploaded_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("contract_completion_photos_key_idx").on(t.completionId, t.idempotencyKey),
]);

export const contractRates = pgTable("contract_rates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  contractId: varchar("contract_id").notNull().references(() => contracts.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  amountCents: integer("amount_cents").notNull(),
  unit: text("unit"),
  note: text("note"),
  sortOrder: integer("sort_order").notNull().default(0),
}, t => [
  index("contract_rates_contract_sort_idx").on(t.contractId, t.sortOrder),
  check("contract_rates_amount", sql`${t.amountCents} >= 0`),
  check("contract_rates_label_length", sql`length(${t.label}) BETWEEN 1 AND 120`),
  check("contract_rates_unit_length", sql`length(${t.unit}) <= 40`),
  check("contract_rates_note_length", sql`length(${t.note}) <= 200`),
]);

export const scheduleDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= "0001-01-01";
}, "Invalid calendar date");
const scheduleWindowSchema = z.object({
  id: z.string().min(1).optional(),
  startDate: scheduleDateSchema,
  endDate: scheduleDateSchema,
});
export const replaceContractScheduleSchema = z.object({
  contract: z.object({
    title: z.string().trim().min(1).max(120),
    startDate: scheduleDateSchema,
    endDate: scheduleDateSchema,
    contractorCompanyId: z.string().min(1),
    pdfObjectKey: z.string().min(1).nullable(),
    extraContractorReason: z.string().trim().max(500).nullable().optional(),
  }).optional(),
  services: z.array(z.object({
    id: z.string().min(1).optional(),
    name: z.string().min(1).max(120),
    description: z.string().max(500).nullable().optional(),
    category: z.enum(serviceCategoryEnum.enumValues),
    kind: z.enum(contractServiceKindEnum.enumValues),
    includedText: z.string().max(60).nullable().optional(),
    cadenceText: z.string().max(160).nullable().optional(),
    covers: z.array(z.string().min(1)).max(25).optional(),
    photoRequired: z.boolean().optional(),
    sortOrder: z.number().int(),
    windows: z.array(scheduleWindowSchema),
  })),
  rates: z.array(z.object({
    label: z.string().min(1).max(120),
    amountCents: z.number().int().min(0).max(2147483647),
    unit: z.string().max(40).nullable().optional(),
    note: z.string().max(200).nullable().optional(),
    sortOrder: z.number().int(),
  })),
});
export const contractCompletionPhotoSchema = z.object({
  uploadURL: z.string().min(1),
  idempotencyKey: z.string().min(1),
});
export const completeContractServiceSchema = z.object({
  completedOn: scheduleDateSchema,
  note: z.string().max(1000).nullable().optional(),
  photos: z.array(contractCompletionPhotoSchema).max(6).optional().refine(
    (arr) => !arr || new Set(arr.map((p) => p.idempotencyKey)).size === arr.length,
    "Each photo needs its own key.",
  ),
});
export const insertContractServiceSchema = createInsertSchema(contractServices).omit({ id: true, createdAt: true, updatedAt: true, archivedAt: true });
export const insertContractServiceWindowSchema = createInsertSchema(contractServiceWindows).omit({ id: true, createdAt: true, updatedAt: true, archivedAt: true });
export const insertContractServiceCompletionSchema = completeContractServiceSchema;
export const insertContractCompletionPhotoSchema = contractCompletionPhotoSchema;
export const insertContractRateSchema = createInsertSchema(contractRates).omit({ id: true });
export type ContractService = typeof contractServices.$inferSelect;
export type ContractServiceWindow = typeof contractServiceWindows.$inferSelect;
export type ContractServiceCompletion = typeof contractServiceCompletions.$inferSelect;
export type ContractCompletionPhoto = typeof contractCompletionPhotos.$inferSelect;
export type ContractRate = typeof contractRates.$inferSelect;
export type ReplaceContractSchedule = z.infer<typeof replaceContractScheduleSchema>;

export const pushTickets = pgTable("push_tickets", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  ticketId: text("ticket_id").notNull(),
  token: text("token").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("push_tickets_created_at_idx").on(table.createdAt),
]);

export type PushTicket = typeof pushTickets.$inferSelect;

export const plannerRecordStatusEnum = pgEnum("planner_record_status", [
  "draft",
  "reviewed",
  "selected_for_estimate",
  "archived",
]);

export const waterSavingsScenarios = pgTable("water_savings_scenarios", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  targetPct: doublePrecision("target_pct").notNull().default(20),
  tier: text("tier").notNull().default("rock"),
  annualBudget: doublePrecision("annual_budget"),
  assumptionsJson: jsonb("assumptions_json").notNull(),
  pinsJson: jsonb("pins_json").notNull().default(sql`'{}'::jsonb`),
  status: text("status").notNull().default("draft"),
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("water_savings_scenarios_org_idx").on(table.organizationId),
]);

export type WaterSavingsScenario = typeof waterSavingsScenarios.$inferSelect;
export type InsertWaterSavingsScenario = typeof waterSavingsScenarios.$inferInsert;

export const plannerRecords = pgTable("planner_records", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  propertyId: varchar("property_id").notNull(),
  recordName: text("record_name").notNull(),
  status: plannerRecordStatusEnum("status").notNull().default("draft"),
  internalNotes: text("internal_notes"),
  assumptionsJson: jsonb("assumptions_json").notNull(),
  groupsJson: jsonb("groups_json").notNull(),
  totalSqft: doublePrecision("total_sqft").notNull().default(0),
  totalEstimatedCost: doublePrecision("total_estimated_cost").notNull().default(0),
  totalAnnualSavings: doublePrecision("total_annual_savings").notNull().default(0),
  paybackYears: doublePrecision("payback_years"),
  scenarioId: varchar("scenario_id").references(() => waterSavingsScenarios.id, { onDelete: "set null" }),
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("planner_records_property_idx").on(table.propertyId),
  index("planner_records_status_idx").on(table.status),
  index("planner_records_scenario_idx").on(table.scenarioId),
]);

export type PlannerRecord = typeof plannerRecords.$inferSelect;
export type InsertPlannerRecord = typeof plannerRecords.$inferInsert;

export const xeriscapePacketStatusEnum = pgEnum("xeriscape_packet_status", [
  "draft",
  "active_proposal_support",
  "superseded",
]);

export const xeriscapePackets = pgTable("xeriscape_packets", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  plannerRecordId: varchar("planner_record_id")
    .notNull()
    .references(() => plannerRecords.id, { onDelete: "cascade" }),
  packetTitle: text("packet_title").notNull(),
  packetSummaryText: text("packet_summary_text"),
  narrativeIntro: text("narrative_intro"),
  narrativeRecommendation: text("narrative_recommendation"),
  narrativeNextSteps: text("narrative_next_steps"),
  packetStatus: xeriscapePacketStatusEnum("packet_status").notNull().default("draft"),
  generatedAt: timestamp("generated_at").defaultNow().notNull(),
  generatedBy: varchar("generated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("xeriscape_packets_record_idx").on(table.plannerRecordId),
  index("xeriscape_packets_status_idx").on(table.packetStatus),
]);

export type XeriscapePacket = typeof xeriscapePackets.$inferSelect;
export type InsertXeriscapePacket = typeof xeriscapePackets.$inferInsert;

export const xeriscapePacketsRelations = relations(xeriscapePackets, ({ one }) => ({
  plannerRecord: one(plannerRecords, { fields: [xeriscapePackets.plannerRecordId], references: [plannerRecords.id] }),
  generatedByUser: one(users, { fields: [xeriscapePackets.generatedBy], references: [users.id] }),
}));

export const plannerRecordsRelations = relations(plannerRecords, ({ one, many }) => ({
  scenario: one(waterSavingsScenarios, {
    fields: [plannerRecords.scenarioId],
    references: [waterSavingsScenarios.id],
  }),
  packets: many(xeriscapePackets),
}));

export const waterSavingsScenariosRelations = relations(waterSavingsScenarios, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [waterSavingsScenarios.organizationId],
    references: [organizations.id],
  }),
  createdByUser: one(users, {
    fields: [waterSavingsScenarios.createdBy],
    references: [users.id],
  }),
  plannerRecords: many(plannerRecords),
}));

export type TaskPageMeta = {
  generatedAt: string;
  role: string;
  communityId: string | null;
  filters: Record<string, string | undefined>;
};

export type TaskPageTaskItem = {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  windowStart: string | null;
  windowEnd: string | null;
  origin: string | null;
  assignedTo: string | null;
  communityId: string;
  acknowledgedAt?: Date | null;
  proofOfWork?: never;
  billingLineItems?: never;
};

export type TaskPageCompletionItem = {
  id: string;
  title: string;
  completedAt: Date;
  origin: string | null;
  priority: string;
  hasPhotos: boolean;
};

export type ContractorTaskPageViewModel = {
  role: "contractor" | "contractor_manager";
  meta: TaskPageMeta;
  activeTasks: TaskPageTaskItem[];
  overdueTasks: TaskPageTaskItem[];
  pendingAcknowledgment: TaskPageTaskItem[];
  upcomingScheduled: TaskPageTaskItem[];
  recentCompletions: TaskPageCompletionItem[];
};

export type HoaAdminTaskPageViewModel = {
  role: "hoa_admin";
  meta: TaskPageMeta;
  requestsByStatus: {
    submittedCount: number;
    acknowledgedCount: number;
    inProgressCount: number;
    completedRecentCount: number;
    topRequests: Array<{ id: string; title: string; priority: string; status: string; createdAt: Date }>;
  };
  upcomingCommunityWork: TaskPageTaskItem[];
  completedCommunityWork: TaskPageCompletionItem[];
  contractorAssignments: TaskPageTaskItem[];
};

export type HoaMemberTaskPageViewModel = {
  role: "hoa_member";
  meta: TaskPageMeta;
  communityUpcoming: TaskPageTaskItem[];
  recentCompletions: TaskPageCompletionItem[];
  myRequests: Array<{ id: string; title: string; priority: string; status: string; createdAt: Date }>;
};

export type PropertyManagerTaskPageViewModel = {
  role: "property_manager";
  meta: TaskPageMeta;
  openRequests: TaskPageTaskItem[];
  overdueWork: TaskPageTaskItem[];
  activeTasks: TaskPageTaskItem[];
  completedSummary: TaskPageCompletionItem[];
};

export type AdminTaskPageViewModel = {
  role: "admin";
  meta: TaskPageMeta;
  openRequests: TaskPageTaskItem[];
  overdueWork: TaskPageTaskItem[];
  activeTasks: TaskPageTaskItem[];
  completedSummary: TaskPageCompletionItem[];
};

export type TaskPageViewModel =
  | ContractorTaskPageViewModel
  | HoaAdminTaskPageViewModel
  | HoaMemberTaskPageViewModel
  | PropertyManagerTaskPageViewModel
  | AdminTaskPageViewModel;

// ---------------------------------------------------------------------------
// Import Batches — admin seed-import audit log
// ---------------------------------------------------------------------------

export const importBatches = pgTable("import_batches", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  mode: varchar("mode").notNull(),           // 'master_bill' | 'seasonal'
  batchLabel: varchar("batch_label").notNull(),
  runBy: varchar("run_by").references(() => users.id, { onDelete: "set null" }),
  runAt: timestamp("run_at").defaultNow().notNull(),
  invoiceCount: integer("invoice_count"),
  taskCount: integer("task_count"),
  completionCount: integer("completion_count"),
  scheduleCount: integer("schedule_count"),
  visitCount: integer("visit_count"),
  // Durable audit trail: every row the import did NOT write, with its reason
  // (parse-stage skips plus explicitly acknowledged unmatched PNC codes).
  skippedRows: jsonb("skipped_rows").$type<Array<{ excelRow: number; reason: string }>>(),
  // The PNC codes an admin explicitly ticked to skip on this run.
  acknowledgedCodes: jsonb("acknowledged_codes").$type<string[]>(),
}, (table) => [
  index("import_batches_run_at_idx").on(table.runAt),
  index("import_batches_mode_idx").on(table.mode),
]);

export type ImportBatch = typeof importBatches.$inferSelect;

// SyncHub — independent of legacy tasks and requests.
export const hubItemTypeEnum = pgEnum("hub_item_type", ["service_request", "extra_work", "project"]);
export const hubStatusEnum = pgEnum("hub_status", ["needs_routing", "submitted", "acknowledged", "price_sent", "approved", "work_done", "completed", "cancelled", "declined", "handled_outside"]);
export const hubSideEnum = pgEnum("hub_side", ["hoa", "contractor"]);
export const hubLaneEnum = pgEnum("hub_lane", ["everyone", "board", "company"]);
export const hubFileKindEnum = pgEnum("hub_file_kind", ["item_photo", "completion_photo", "message_photo", "reopen_photo", "outside_photo", "quote_pdf", "invoice_pdf", "outside_pdf", "override_proof"]);
export const hubScreenRecEnum = pgEnum("hub_screen_rec", ["approve", "none", "decline"]);
export const hubOverrideStateEnum = pgEnum("hub_override_state", ["pending", "confirmed", "disputed", "taken_back"]);
export const hubItemNumberSeq = pgSequence("hub_item_number_seq", { startWith: 1001 });

export const hubItems = pgTable("hub_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  number: integer("number").notNull().default(sql`nextval('hub_item_number_seq')`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  assetId: varchar("asset_id").references(() => assets.id, { onDelete: "set null" }),
  type: hubItemTypeEnum("type").notNull(),
  category: serviceCategoryEnum("category").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  safety: boolean("safety").notNull().default(false),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  locationText: text("location_text"),
  requireCompletionPhoto: boolean("require_completion_photo").notNull().default(true),
  createdSide: hubSideEnum("created_side").notNull(),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  status: hubStatusEnum("status").notNull(),
  contractorCompanyId: varchar("contractor_company_id").references(() => companies.id, { onDelete: "restrict" }),
  routedAt: timestamp("routed_at"),
  routedBy: varchar("routed_by").references(() => users.id),
  acknowledgedAt: timestamp("acknowledged_at"),
  acknowledgedBy: varchar("acknowledged_by").references(() => users.id),
  plannedDate: date("planned_date"),
  crewUserId: varchar("crew_user_id").references(() => users.id, { onDelete: "set null" }),
  priceCents: integer("price_cents"),
  priceSentAt: timestamp("price_sent_at"),
  priceSentBy: varchar("price_sent_by").references(() => users.id),
  priceRound: integer("price_round").notNull().default(0),
  screenedAt: timestamp("screened_at"),
  screenedBy: varchar("screened_by").references(() => users.id),
  screenRec: hubScreenRecEnum("screen_rec"),
  screenNote: text("screen_note"),
  approvedAt: timestamp("approved_at"),
  approvedBy: varchar("approved_by").references(() => users.id),
  approvalNote: text("approval_note"),
  approvedByOverrideId: varchar("approved_by_override_id").references((): AnyPgColumn => hubOverrides.id),
  declinedAt: timestamp("declined_at"),
  declinedBy: varchar("declined_by").references(() => users.id),
  declineNote: text("decline_note"),
  revisionRequestedAt: timestamp("revision_requested_at"),
  revisionRequestedBy: varchar("revision_requested_by").references(() => users.id),
  revisionNote: text("revision_note"),
  workDoneAt: timestamp("work_done_at"),
  workDoneBy: varchar("work_done_by").references(() => users.id),
  completedOn: date("completed_on"),
  completedAt: timestamp("completed_at"),
  completedBy: varchar("completed_by").references(() => users.id),
  completionNote: text("completion_note"),
  reopenedAt: timestamp("reopened_at"),
  reopenedBy: varchar("reopened_by").references(() => users.id),
  reopenReason: varchar("reopen_reason"),
  reopenNote: text("reopen_note"),
  reopenCount: integer("reopen_count").notNull().default(0),
  cancelledAt: timestamp("cancelled_at"),
  cancelledBy: varchar("cancelled_by").references(() => users.id),
  cancelReason: varchar("cancel_reason"),
  cancelNote: text("cancel_note"),
  outsideAt: timestamp("outside_at"),
  outsideBy: varchar("outside_by").references(() => users.id),
  outsideReason: varchar("outside_reason"),
  outsideVendor: text("outside_vendor"),
  outsideNote: text("outside_note"),
  outsideDoneOn: date("outside_done_on"),
  /** The work was for the property as a whole, not one thing on its map. */
  wholeProperty: boolean("whole_property").notNull().default(false),
  followUpOfItemId: varchar("follow_up_of_item_id").references((): AnyPgColumn => hubItems.id, { onDelete: "set null" }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  check("hub_items_routing_check", sql`${t.status} IN ('needs_routing','cancelled','handled_outside') OR ${t.contractorCompanyId} IS NOT NULL`),
  check("hub_items_project_check", sql`${t.type} <> 'project'`),
  check("hub_items_price_check", sql`${t.priceCents} >= 0`),
  index("hub_items_asset_idx").on(t.assetId).where(sql`${t.assetId} IS NOT NULL`),
  uniqueIndex("hub_items_number_idx").on(t.number),
  index("hub_items_community_id_status_idx").on(t.communityId, t.status),
  index("hub_items_contractor_company_id_status_idx").on(t.contractorCompanyId, t.status),
  index("hub_items_crew_user_id_idx").on(t.crewUserId).where(sql`${t.crewUserId} IS NOT NULL`),
  index("hub_items_follow_up_of_item_id_idx").on(t.followUpOfItemId),
]);
export const insertHubItemSchema = createInsertSchema(hubItems).omit({ id: true, number: true, createdAt: true, updatedAt: true });
export type HubItem = typeof hubItems.$inferSelect;
export type InsertHubItem = z.infer<typeof insertHubItemSchema>;

/** Every map item a finished work order was done on. The item's own assetId is the first of them. */
export const hubItemAssets = pgTable("hub_item_assets", {
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  assetId: varchar("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.itemId, t.assetId] }), index("hub_item_assets_asset_idx").on(t.assetId)]);

export const hubItemCompanies = pgTable("hub_item_companies", {
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  companyId: varchar("company_id").notNull().references(() => companies.id),
  addedAt: timestamp("added_at").notNull().defaultNow(),
  removedAt: timestamp("removed_at"),
}, (t) => [
  primaryKey({ columns: [t.itemId, t.companyId] }),
  index("hub_item_companies_company_id_idx").on(t.companyId),
]);
export const insertHubItemCompanySchema = createInsertSchema(hubItemCompanies).omit({ addedAt: true });
export type HubItemCompany = typeof hubItemCompanies.$inferSelect;
export type InsertHubItemCompany = z.infer<typeof insertHubItemCompanySchema>;

export const hubEvents = pgTable("hub_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  at: timestamp("at").notNull().defaultNow(),
  actorUserId: varchar("actor_user_id").references(() => users.id),
  kind: varchar("kind", { length: 40 }).notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  showsInEveryone: boolean("shows_in_everyone").notNull().default(false),
}, (t) => [
  index("hub_events_item_id_at_idx").on(t.itemId, t.at),
]);
export const insertHubEventSchema = createInsertSchema(hubEvents).omit({ id: true, at: true });
export type HubEvent = typeof hubEvents.$inferSelect;
export type InsertHubEvent = z.infer<typeof insertHubEventSchema>;

export const hubMessages = pgTable("hub_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  lane: hubLaneEnum("lane").notNull(),
  laneCompanyId: varchar("lane_company_id").references(() => companies.id),
  authorUserId: varchar("author_user_id").notNull().references(() => users.id),
  authorAsSupport: boolean("author_as_support").notNull().default(false),
  body: text("body").notNull(),
  replyToMessageId: varchar("reply_to_message_id").references((): AnyPgColumn => hubMessages.id, { onDelete: "set null" }),
  mentions: jsonb("mentions").$type<string[]>().notNull().default([]),
  crewVisible: boolean("crew_visible").notNull().default(false),
  clientKey: varchar("client_key", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  editedAt: timestamp("edited_at"),
  deletedAt: timestamp("deleted_at"),
  deletedBy: varchar("deleted_by").references(() => users.id),
  deleteReason: text("delete_reason"),
}, (t) => [
  check("hub_messages_lane_check", sql`(${t.lane} = 'company') = (${t.laneCompanyId} IS NOT NULL)`),
  uniqueIndex("hub_messages_item_id_author_user_id_client_key_idx").on(t.itemId, t.authorUserId, t.clientKey),
  index("hub_messages_item_id_lane_lane_company_id_created_at_idx").on(t.itemId, t.lane, t.laneCompanyId, t.createdAt),
]);
export const insertHubMessageSchema = createInsertSchema(hubMessages).omit({ id: true, createdAt: true });
export type HubMessage = typeof hubMessages.$inferSelect;
export type InsertHubMessage = z.infer<typeof insertHubMessageSchema>;

export const hubOverrides = pgTable("hub_overrides", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  staffUserId: varchar("staff_user_id").notNull().references(() => users.id),
  action: varchar("action", { length: 20 }).notNull(),
  priceRound: integer("price_round").notNull(),
  authorizedByUserId: varchar("authorized_by_user_id").notNull().references(() => users.id),
  authorizedVia: varchar("authorized_via", { length: 20 }).notNull(),
  authorizedAt: timestamp("authorized_at").notNull(),
  reason: text("reason").notNull(),
  state: hubOverrideStateEnum("state").notNull().default("pending"),
  answeredAt: timestamp("answered_at"),
  answerNote: text("answer_note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("hub_overrides_authorized_by_user_id_state_idx").on(t.authorizedByUserId, t.state),
  index("hub_overrides_created_at_idx").on(t.createdAt),
]);
export const insertHubOverrideSchema = createInsertSchema(hubOverrides).omit({ id: true, createdAt: true });
export type HubOverride = typeof hubOverrides.$inferSelect;
export type InsertHubOverride = z.infer<typeof insertHubOverrideSchema>;

export const hubFiles = pgTable("hub_files", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  messageId: varchar("message_id").references(() => hubMessages.id, { onDelete: "cascade" }),
  overrideId: varchar("override_id").references(() => hubOverrides.id),
  kind: hubFileKindEnum("kind").notNull(),
  objectPath: text("object_path").notNull(),
  contentType: varchar("content_type", { length: 100 }).notNull(),
  fileName: text("file_name"),
  priceRound: integer("price_round"),
  uploadedBy: varchar("uploaded_by").notNull().references(() => users.id),
  idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hub_files_item_id_idempotency_key_idx").on(t.itemId, t.idempotencyKey),
  index("hub_files_item_id_kind_idx").on(t.itemId, t.kind),
]);
export const insertHubFileSchema = createInsertSchema(hubFiles).omit({ id: true, createdAt: true });
export type HubFile = typeof hubFiles.$inferSelect;
export type InsertHubFile = z.infer<typeof insertHubFileSchema>;

export const hubReads = pgTable("hub_reads", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  laneKey: varchar("lane_key", { length: 60 }).notNull(),
  lastReadAt: timestamp("last_read_at").notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.itemId, t.laneKey] }),
]);
export const insertHubReadSchema = createInsertSchema(hubReads);
export type HubRead = typeof hubReads.$inferSelect;
export type InsertHubRead = z.infer<typeof insertHubReadSchema>;

export const hubBannerSeen = pgTable("hub_banner_seen", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  eventId: varchar("event_id").notNull().references(() => hubEvents.id, { onDelete: "cascade" }),
  seenAt: timestamp("seen_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.eventId] }),
]);
export const insertHubBannerSeenSchema = createInsertSchema(hubBannerSeen).omit({ seenAt: true });
export type HubBannerSeen = typeof hubBannerSeen.$inferSelect;
export type InsertHubBannerSeen = z.infer<typeof insertHubBannerSeenSchema>;

export const hubAlertBundles = pgTable("hub_alert_bundles", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemId: varchar("item_id").notNull().references(() => hubItems.id, { onDelete: "cascade" }),
  lastAlertAt: timestamp("last_alert_at").notNull(),
  notificationId: varchar("notification_id").references(() => notifications.id, { onDelete: "set null" }),
  countSince: integer("count_since").notNull().default(1),
}, (t) => [
  primaryKey({ columns: [t.userId, t.itemId] }),
]);
export const insertHubAlertBundleSchema = createInsertSchema(hubAlertBundles);
export type HubAlertBundle = typeof hubAlertBundles.$inferSelect;
export type InsertHubAlertBundle = z.infer<typeof insertHubAlertBundleSchema>;

export * from './hubBodies';

// These columns must never join the full community/user rows returned to customers.
export const communityProfiles = pgTable('community_profiles', {
  communityId: varchar('community_id').primaryKey().references(() => communities.id, { onDelete: 'cascade' }),
  stage: text('stage').$type<'setup' | 'live' | 'paused'>().notNull().default('setup'),
  managementCompanyId: varchar('management_company_id').references(() => companies.id, { onDelete: 'set null' }),
  selfManaged: boolean('self_managed').notNull().default(false),
  layersNotNeeded: text('layers_not_needed').array().notNull().default(sql`'{}'::text[]`),
  crmUrl: text('crm_url'),
  startedAt: timestamp('started_at').notNull().defaultNow(),
  liveAt: timestamp('live_at'),
  liveBy: varchar('live_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => [
  check('community_profiles_stage_check', sql`${t.stage} in ('setup','live','paused')`),
  check('community_profiles_management_check', sql`not (${t.selfManaged} and ${t.managementCompanyId} is not null)`),
]);
export const userActivity = pgTable('user_activity', {
  userId: varchar('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  lastActiveAt: timestamp('last_active_at').notNull(),
});

export const mapSuggestions = pgTable("map_suggestions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  assetId: varchar("asset_id").references(() => assets.id, { onDelete: "set null" }),
  kind: varchar("kind").notNull(),
  assetType: varchar("asset_type"),
  itemName: text("item_name"),
  latitude: doublePrecision("latitude"), longitude: doublePrecision("longitude"),
  note: text("note"), photoPath: text("photo_path"),
  status: varchar("status").notNull().default("open"), reason: text("reason"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  decidedBy: varchar("decided_by").references(() => users.id), decidedAt: timestamp("decided_at"),
  clientKey: varchar("client_key", { length: 64 }).notNull(),
}, t => [
  uniqueIndex("map_suggestions_retry_idx").on(t.createdBy, t.clientKey),
  index("map_suggestions_list_idx").on(t.communityId,t.status,t.createdAt),
  check("map_suggestions_kind_check", sql`${t.kind} in ('missing','moved','gone','details')`),
  check("map_suggestions_status_check", sql`${t.status} in ('open','fixed','declined')`),
  check("map_suggestions_note_check", sql`length(${t.note}) <= 1000`),
  check("map_suggestions_reason_check", sql`length(${t.reason}) <= 500`),
  check("map_suggestions_check", sql`(${t.latitude} IS NULL)=(${t.longitude} IS NULL) AND (${t.kind} NOT IN ('missing','moved') OR ${t.latitude} IS NOT NULL)`),
  check("map_suggestions_check1", sql`${t.status} <> 'declined' OR coalesce(trim(${t.reason}),'') <> ''`),
  check("map_suggestions_check2", sql`(${t.status}='open')=(${t.decidedBy} IS NULL) AND (${t.status}='open')=(${t.decidedAt} IS NULL)`),
]);

/** The words people add to a property's printed maps, one row for each kind of map. */
export const mapPrintNotes = pgTable("map_print_notes", {
  communityId: varchar("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  map: varchar("map").notNull(),
  callout: text("callout").notNull().default(""),
  notes: text("notes").notNull().default(""),
  updatedBy: varchar("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.communityId, t.map] }),
  check("map_print_notes_map_check", sql`${t.map} in ('property','water','trees','snow','work')`),
  check("map_print_notes_callout_check", sql`length(${t.callout}) <= 120`),
  check("map_print_notes_notes_check", sql`length(${t.notes}) <= 600`),
]);
