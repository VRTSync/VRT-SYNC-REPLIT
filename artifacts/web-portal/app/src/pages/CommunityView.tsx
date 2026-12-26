import { useEffect, useState } from "react";
import { useSearch, useLocation } from "wouter";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { useCommunity } from "../community";
import { PageBand } from "../ui/PageBand";
import { PropertyBadge } from "../ui/PropertyBadge";
import { SectionTabs } from "../ui/SectionTabs";
import { CommunityPanel } from "../staff/CommunityPanel";
import {
  type Row,
  useStaff,
  stages,
  subtitle,
  detailUrl,
} from "../staff/model";
import { TabBoundary, Load, type Community } from "../staff/community/shared";
import { Overview, CommunityMap } from "../staff/community/Overview";
import {
  Work,
  Schedule,
  Documents,
  Invoices,
} from "../staff/community/Records";
import { People, Settings } from "../staff/community/Admin";
import NotFound from "./NotFound";
import "../staff/community/view.css";
const tabs = [
  { id: "overview", label: "Overview" },
  { id: "map", label: "Map" },
  { id: "work", label: "Work orders" },
  { id: "schedule", label: "Schedule" },
  { id: "people", label: "People" },
  { id: "documents", label: "Documents" },
  { id: "invoices", label: "Invoices" },
  { id: "settings", label: "Settings" },
];
function safeCRM(value?: string | null) {
  if (!value || value.length > 500 || !/^https:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && url.protocol === "https:")
      return url.href;
  } catch {
    return;
  }
}
export default function CommunityView({ id }: { id: string }) {
  const q = useStaff<Community>("communities/" + encodeURIComponent(id)),
    row = q.data;
  const cache = useQueryClient(),
    { setActive, ready, communities, error: propertyError } = useCommunity();
  const [panel, edit] = useState<"name" | "crmUrl" | "stage" | null>(null),
    [notice, show] = useState("");
  const [path, go] = useLocation(),
    params = new URLSearchParams(useSearch());
  const tab = tabs.find((t) => t.id === params.get("tab"))?.id ?? "overview";
  const branch = communities.some(
    (c) => c.id === id && c.organizationId != null,
  );
  useEffect(() => {
    if (!branch) return;
    const suffix =
      tab === "map"
        ? "/layers"
        : tab === "people"
          ? "/members"
          : tab === "settings"
            ? "/packs"
            : "";
    window.location.replace(
      "/web/admin/community/" + encodeURIComponent(id) + suffix,
    );
  }, [branch, id, tab]);
  const filters = new URLSearchParams();
  for (const key of ["q", "stage", "company", "sort"])
    if (params.has(key)) filters.set(key, params.get(key)!);
  function select(key: string) {
    params.set("tab", key);
    go(path + "?" + params);
  }
  // Confirm HOA scope independently if the overview request fails. The shell's
  // community list also contains commercial locations and cannot establish it.
  const notFound = q.error instanceof ApiError && q.error.status === 404;
  const list = useQuery({
    queryKey: ["staff", "view-fallback", id],
    enabled: q.isError && !row && !notFound,
    retry: false,
    queryFn: ({ signal }) => api<Row[]>("/api/staff/communities", { signal }),
  });
  const identity = row ?? list.data?.find((c) => c.id === id);
  useEffect(() => {
    if (ready && identity) setActive(identity.id);
  }, [ready, identity?.id, setActive]);
  useEffect(() => {
    try {
      const key = "staff-live:" + detailUrl(id),
        message = sessionStorage.getItem(key);
      if (message) {
        show(message);
        sessionStorage.removeItem(key);
      }
    } catch {}
  }, [id]);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => show(""), 5000);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  if (branch || (notFound && !ready && !propertyError))
    return <p role="status">Loading property…</p>;
  if (notFound || (!identity && list.isSuccess)) return <NotFound />;
  if (!identity)
    return (
      <Load
        error={list.isError}
        retry={() => {
          void q.refetch();
          void list.refetch();
        }}
      />
    );
  const name = identity.name,
    crm = safeCRM(row?.profile.crmUrl);
  async function refresh() {
    await Promise.all(
      ["staff", "admin-users-overview", "communities"].map((key) =>
        cache.invalidateQueries({ queryKey: [key] }),
      ),
    );
  }
  const load = <Load error={q.isError} retry={q.refetch} />;
  return (
    <div className="st-page cv" data-testid="community-view">
      <PageBand
        iconNode={<PropertyBadge id={id} name={name} size={46} />}
        kicker="COMMUNITY"
        title={name}
        tag={stages[identity.stage]}
        sub={subtitle(identity)}
        actions={
          <>
            <a
              className="btn btn-secondary"
              data-testid="communities-back"
              href={"/app/communities" + (filters.size ? "?" + filters : "")}
            >
              ← Communities
            </a>
            {row &&
              (crm ? (
                <a
                  className="btn btn-secondary"
                  data-testid="crm-open"
                  href={crm}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in CRM
                </a>
              ) : (
                <button
                  className="btn btn-secondary"
                  data-testid="crm-add"
                  onClick={() => edit("crmUrl")}
                >
                  Add CRM link
                </button>
              ))}
            <button
              disabled={!row}
              className="btn btn-primary"
              data-testid="community-edit"
              onClick={() => edit("name")}
            >
              Edit community
            </button>
          </>
        }
      />
      {notice && <div role="status">{notice}</div>}
      <SectionTabs
        label="Community sections"
        testId="community-tabs"
        tabs={tabs}
        active={tab}
        select={select}
      />
      <div
        role="tabpanel"
        aria-label={tabs.find((t) => t.id === tab)?.label}
        data-testid={"panel-" + tab}
      >
        <TabBoundary key={tab}>
          {tab === "work" ? (
            <Work id={id} />
          ) : tab === "schedule" ? (
            <Schedule id={id} row={row} />
          ) : tab === "documents" ? (
            <Documents id={id} />
          ) : tab === "invoices" ? (
            <Invoices id={id} />
          ) : tab === "people" ? (
            <People row={identity} refresh={refresh} />
          ) : !row || q.isError ? (
            load
          ) : tab === "settings" ? (
            <Settings row={row} refresh={refresh} edit={edit} />
          ) : tab === "map" ? (
            <CommunityMap row={row} large />
          ) : (
            <Overview row={row} select={select} />
          )}
        </TabBoundary>
      </div>
      {panel && row && (
        <CommunityPanel
          row={row}
          focus={panel === "name" ? undefined : panel}
          close={() => edit(null)}
        />
      )}
    </div>
  );
}
