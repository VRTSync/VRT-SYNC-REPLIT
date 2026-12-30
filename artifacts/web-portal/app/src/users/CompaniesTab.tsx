import { useMemo, useState } from "react";
import { Tag } from "../ui/Tag";
import {
  companyKindLabel,
  companyStats,
  listCompaniesAndOrgs,
  type CompanyListKind,
  type UsersOverview,
} from "./model";

interface Props {
  overview: UsersOverview;
  onOpenCompany: (id: string) => void;
  onAddCompany: () => void;
}

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

export default function CompaniesTab({ overview, onOpenCompany, onAddCompany }: Props) {
  const [kindFilter, setKindFilter] = useState<CompanyListKind | "">("");
  const [showInactive, setShowInactive] = useState(false);

  const allVisible = useMemo(
    () => listCompaniesAndOrgs(overview, "", showInactive),
    [overview, showInactive],
  );

  const filtered = useMemo(
    () => listCompaniesAndOrgs(overview, kindFilter, showInactive),
    [overview, kindFilter, showInactive],
  );

  const counts = useMemo(() => {
    let contractor = 0;
    let management_company = 0;
    let organization = 0;
    for (const item of allVisible) {
      if (item.kind === "contractor") contractor++;
      else if (item.kind === "management_company") management_company++;
      else organization++;
    }
    return {
      all: allVisible.length,
      contractor,
      management_company,
      organization,
    };
  }, [allVisible]);

  return (
    <div className="usr-tab-body" data-testid="tab-panel-companies">
      <p className="usr-tab-intro">
        Contractor companies do the work. Management companies manage HOAs for the board. Commercial
        clients are businesses with many locations, like a bank with branches; their locations stay on the
        Commercial Clients page.
      </p>

      <div className="usr-chips-row">
        <div className="usr-chips" role="group" aria-label="Filter companies by type" data-testid="company-chips">
          <button
            type="button"
            className={"usr-chip" + (kindFilter === "" ? " is-active" : "")}
            onClick={() => setKindFilter("")}
            data-testid="chip-kind-all"
          >
            <span>All</span>
            <span className="usr-chip-count">{counts.all}</span>
          </button>

          <button
            type="button"
            className={"usr-chip" + (kindFilter === "contractor" ? " is-active" : "")}
            onClick={() => setKindFilter((k) => (k === "contractor" ? "" : "contractor"))}
            data-testid="chip-kind-contractor"
          >
            <span className="usr-role-dot" style={{ background: "var(--kind-contractor)" }} aria-hidden="true" />
            <span>Contractors</span>
            <span className={"usr-chip-count" + (counts.contractor === 0 ? " is-zero" : "")}>
              {counts.contractor}
            </span>
          </button>

          <button
            type="button"
            className={"usr-chip" + (kindFilter === "management_company" ? " is-active" : "")}
            onClick={() => setKindFilter((k) => (k === "management_company" ? "" : "management_company"))}
            data-testid="chip-kind-management_company"
          >
            <span
              className="usr-role-dot"
              style={{ background: "var(--kind-management_company)" }}
              aria-hidden="true"
            />
            <span>Management companies</span>
            <span className={"usr-chip-count" + (counts.management_company === 0 ? " is-zero" : "")}>
              {counts.management_company}
            </span>
          </button>

          <button
            type="button"
            className={"usr-chip" + (kindFilter === "organization" ? " is-active" : "")}
            onClick={() => setKindFilter((k) => (k === "organization" ? "" : "organization"))}
            data-testid="chip-kind-organization"
          >
            <span className="usr-role-dot" style={{ background: "var(--kind-organization)" }} aria-hidden="true" />
            <span>Commercial clients</span>
            <span className={"usr-chip-count" + (counts.organization === 0 ? " is-zero" : "")}>
              {counts.organization}
            </span>
          </button>
        </div>

        <label className="usr-toggle" data-testid="toggle-show-inactive">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
          />
          <span>Show inactive</span>
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="usr-empty usr-empty--card" data-testid="companies-empty-state">
          {kindFilter === "organization" ? (
            <>
              <div className="usr-empty-title">No commercial clients yet</div>
              <div className="usr-empty-sub">
                Add commercial clients on the Commercial Clients page.
              </div>
              <a href="/web/admin/organizations" className="btn btn-secondary btn-sm">
                Open Commercial Clients
              </a>
            </>
          ) : (
            <>
              <div className="usr-empty-title">
                {kindFilter ? `No ${companyKindLabel(kindFilter)}s yet` : "No companies yet"}
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onAddCompany}
                data-testid="button-empty-add-company"
              >
                + Add company
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="usr-company-grid" data-testid="company-grid">
          {filtered.map((item) => {
            const stats = companyStats(overview, item.id);
            const peopleCount = stats.activeUsers.length;
            const visibleAvatars = stats.avatars.slice(0, 6);
            const overflow = stats.avatars.length - visibleAvatars.length;
            const crew = item.kind === 'contractor' && overview.companies.find(c=>c.id===item.id);
            const isOrg = item.kind === "organization";

            return (
              <button
                key={`${item.kind}-${item.id}`}
                type="button"
                className={"usr-co-card" + (item.isActive ? "" : " is-inactive")}
                style={{ ["--kind-color" as string]: `var(--kind-${item.kind})` }}
                onClick={() => onOpenCompany(item.id)}
                data-testid={`card-company-${item.id}`}
              >
                <div className="usr-co-card-top">
                  <span className="usr-co-kind">{companyKindLabel(item.kind)}</span>
                  {crew&&(crew.crewFeatures||crew.crewFeaturesRequestedAt)&&<span className={"hf-pill "+(crew.crewFeatures?"green":"amber")} data-testid={"crew-tag-"+item.id}>{crew.crewFeatures?"Crew features":"Crew features requested"}</span>}
                  {!item.isActive && <Tag tone="light">Inactive</Tag>}
                </div>

                <div className="usr-co-name">{item.name}</div>

                <div className="usr-co-stats">
                  <div className="usr-co-stat">
                    <span className="usr-co-stat-num">{peopleCount}</span>
                    <span className="usr-co-stat-lbl">{peopleCount === 1 ? "person" : "people"}</span>
                  </div>
                  <div className="usr-co-stat">
                    {isOrg ? (
                      <>
                        <span className="usr-co-stat-num">—</span>
                        <span className="usr-co-stat-lbl">locations on their page</span>
                      </>
                    ) : (
                      <>
                        <span className="usr-co-stat-num">{stats.properties?.length ?? 0}</span>
                        <span className="usr-co-stat-lbl">
                          {plural(stats.properties?.length ?? 0, "property", "properties").replace(/^\d+\s+/, "")}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="usr-co-avatars">
                  {peopleCount === 0 ? (
                    <span className="usr-amber-text usr-co-nobody">Nobody yet.</span>
                  ) : (
                    <>
                      {visibleAvatars.map((a) => (
                        <span
                          key={a.id}
                          className="usr-avatar usr-avatar--xs"
                          style={{ background: a.color }}
                          title={a.name}
                          aria-hidden="true"
                        >
                          {a.initials}
                        </span>
                      ))}
                      {overflow > 0 && <span className="usr-avatar-more">+{overflow}</span>}
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
