import { useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import type { UsersOverview } from "../users/model";
import { type Detail, endpoint } from "./model";
import { Panel } from "./Common";
export type Actions = { row: Detail; refresh: () => Promise<void> };
export function Choose({
  row,
  refresh,
  overview,
  allCompanies = false,
  close,
}: Pick<Actions,"refresh"> & {
  row: Pick<Detail,"id"|"name">;
  overview: UsersOverview;
  allCompanies?: boolean;
  close: () => void;
}) {
  const [id, set] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const companies = overview.companies.filter(
      (c) => c.isActive && (allCompanies || c.kind === "contractor"),
    ),
    company = companies.find((c) => c.id === id);
  const count = overview.users.filter(
    (u) => u.isActive && u.companyId === id,
  ).length;
  async function submit() {
    wait(true);
    try {
      await api(`/api/communities/${encodeURIComponent(row.id)}/members`, {
        method: "POST",
        body: { companyId: id },
      });
      await refresh();
      close();
    } catch (e) {
      fail(errorMessage(e));
      wait(false);
    }
  }
  return (
    <Panel
      title={allCompanies ? "Choose company" : "Choose contractor"}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="usr-drawer-body st-form">
        <label>
          {allCompanies ? "Company" : "Contractor company"}
          <select
            disabled={busy}
            data-testid="contractor-company"
            value={id}
            onChange={(e) => set(e.target.value)}
          >
            <option value="">Choose a company</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {company && (
          <p>
            This gives {count} {count === 1 ? "person" : "people"} from{" "}
            {company.name} access to {row.name}.
          </p>
        )}
        {(!companies.length || (company && !count)) && (
          <a data-testid="contractor-users" href="/app/users?tab=companies">
            Add a company or people in Users
          </a>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          className="btn btn-primary"
          data-testid="grant-access"
          disabled={!count || busy || !company}
          onClick={submit}
        >
          Confirm access
        </button>
      </div>
    </Panel>
  );
}
type Asset = {
  assetType: string;
  latitude: number | null;
  longitude: number | null;
  featureRef: string | null;
  mapLayerId: string | null;
};
export function MapLines({ row, refresh }: Actions) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const { layers, missingDetails } = row.steps.map,
    id = encodeURIComponent(row.id);
  const q = useQuery({
    queryKey: ["staff", "missing", id, missingDetails],
    enabled: missingDetails > 0,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const [assets, types] = await Promise.all([
        api<Asset[]>(`/api/communities/${id}/assets/incomplete`, { signal }),
        api<{ key: string; layerKey: string }[]>("/api/asset-types?all=true", {
          signal,
        }),
      ]);
      const keys = new Map(types.map((t) => [t.key, t.layerKey])),
        counts = new Map<string, number>();
      for (const a of assets) {
        const key = keys.get(a.assetType);
        if (
          key &&
          ((a.mapLayerId != null && a.featureRef != null) ||
            (a.latitude != null &&
              a.longitude != null &&
              Math.abs(a.latitude) <= 90 &&
              Math.abs(a.longitude) <= 180))
        )
          counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    },
  });
  async function toggle(key: string) {
    wait(true);
    fail("");
    const list = row.profile.layersNotNeeded;
    try {
      await api(endpoint + "/" + id, {
        method: "PATCH",
        body: {
          layersNotNeeded: list.includes(key)
            ? list.filter((k) => k !== key)
            : [...list, key],
        },
      });
      await refresh();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {layers.map((l) => (
        <div className="st-line" key={l.key}>
          <span>
            {l.items || l.notNeeded ? "✓" : "○"} {l.name}
            <small>
              {l.items} mapped ·{" "}
              {missingDetails && !q.data
                ? "Checking details"
                : `${missingDetails ? (q.data?.get(l.key) ?? 0) : 0} missing details`}
              {l.notNeeded ? " · Not needed" : ""}
            </small>
          </span>
          {row.stage !== "live" && (
            <>
              {(!l.items || l.notNeeded) && (
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  data-testid={"toggle-" + l.key}
                  onClick={() => toggle(l.key)}
                >
                  {l.notNeeded ? "Undo" : "Not needed"}
                </button>
              )}
              <a
                className="btn btn-secondary"
                data-testid={"map-" + l.key}
                href={`/web/admin/community/${encodeURIComponent(row.id)}/layers`}
              >
                Open map
              </a>
            </>
          )}
        </div>
      ))}
      {q.error && (
        <button
          className="btn btn-secondary"
          data-testid="retry-details"
          onClick={() => q.refetch()}
        >
          Try again for missing details
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
export function Upload({ row, refresh }: Actions) {
  const input = useRef<HTMLInputElement>(null),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function upload(file: File) {
    wait(true);
    fail("");
    try {
      const { uploadURL } = await api<{ uploadURL: string }>(
        "/api/objects/upload",
        { method: "POST" },
      );
      const put = await fetch(uploadURL, { method: "PUT", body: file });
      if (!put.ok) throw Error("File upload failed.");
      const { objectPath: fileRef } = await api<{ objectPath: string }>(
        "/api/objects/confirm",
        { method: "POST", body: { uploadURL } },
      );
      await api("/api/drive/files", {
        method: "POST",
        body: {
          communityId: row.id,
          folderId: null,
          name: file.name,
          fileRef,
          mimeType: file.type || null,
          sizeBytes: file.size || null,
        },
      });
      await refresh();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <input
        type="file"
        hidden
        ref={input}
        data-testid="document-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = "";
        }}
      />
      <button
        disabled={busy}
        className="btn btn-secondary"
        data-testid="document-upload"
        onClick={() => input.current?.click()}
      >
        {busy ? "Uploading…" : "Upload"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
