import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { roleLabel } from "@workspace/roles";
import { initials, isStaff, useMe } from "../session";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { Tag } from "../ui/Tag";
import { AttentionItem } from "../ui/AttentionItem";
import { Icon } from "../shell/icons";
import PersonPanel from "../users/PersonPanel";
import AddUser from "../users/AddUser";
import CompaniesTab from "../users/CompaniesTab";
import CompanyPanel from "../users/CompanyPanel";
import AddCompany from "../users/AddCompany";
import RolesTab from "../users/RolesTab";
import {
  attentionItems,
  avatarColor,
  DEFAULT_FILTERS,
  filterUsers,
  formatAddedDate,
  listCompaniesAndOrgs,
  propertiesLabel,
  tabFromSearch,
  type AttentionAction,
  type CompanyListItem,
  type UserFilters,
  type UsersTab,
} from "../users/model";
import { ROLE_ORDER, roleColorVar, type UserRoleKey } from "../users/roles";
import { useUsersOverview } from "../users/useUsers";

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

export default function UsersPage() {
  const meQuery = useMe();
  const me = meQuery.data;
  const staff = Boolean(me && isStaff(me.user.role));

  const overviewQuery = useUsersOverview(staff);
  const overview = overviewQuery.data;

  const [tab, setTab] = useState<UsersTab>(() =>
    typeof window === "undefined" ? "users" : tabFromSearch(window.location.search),
  );
  const [filters, setFilters] = useState<UserFilters>(DEFAULT_FILTERS);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [openChecklistOnPanel, setOpenChecklistOnPanel] = useState(false);
  const search = useSearch();
  const [initialCommunity,setInitialCommunity] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addInitialRole, setAddInitialRole] = useState<UserRoleKey | "">("");
  const [addInitialCompanyId, setAddInitialCompanyId] = useState("");
  const [addInitialOrgId, setAddInitialOrgId] = useState("");
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [addCompanyOpen, setAddCompanyOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const selectTab = useCallback((next: UsersTab, pushHistory = true) => {
    setTab(next);
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (next === "users") params.delete("tab");
    else params.set("tab", next);
    const nextSearch = params.toString();
    const nextUrl = window.location.pathname + (nextSearch ? `?${nextSearch}` : "") + window.location.hash;
    if (nextUrl !== window.location.pathname + window.location.search + window.location.hash) {
      if (pushHistory) window.history.pushState({ tab: next }, "", nextUrl);
      else window.history.replaceState({ tab: next }, "", nextUrl);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPop = () => {
      setTab(tabFromSearch(window.location.search));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const openAddUser = useCallback(
    (opts?: { community?: string; role?: UserRoleKey | ""; companyId?: string; organizationId?: string }) => {
      setInitialCommunity(opts?.community ?? "");
      setAddInitialRole(opts?.role ?? "");
      setAddInitialCompanyId(opts?.companyId ?? "");
      setAddInitialOrgId(opts?.organizationId ?? "");
      setAddOpen(true);
    },
    [],
  );

  // ?add=1 opens Add user on load, then removes the parameter from the URL
  useEffect(() => {
    if (!staff || !overview || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("add") === "1") {
      const role = ROLE_ORDER.find(r=>r===params.get('role') && ['hoa_admin','hoa_member','property_manager','contractor_manager'].includes(r));
      const community = overview.communities.find(c=>c.id===params.get('community'))?.id;
      openAddUser({role,community});
      params.delete('role');params.delete('community');params.delete('add');
    } else if (params.has('person') || params.has('company')) {
      setSelectedUserId(overview.users.find(u=>u.id===params.get('person'))?.id ?? null);
      if (!params.has('person')) setSelectedCompanyId(overview.companies.find(c=>c.id===params.get('company'))?.id ?? null);
      params.delete('person');params.delete('company');
    } else return;
    const nextSearch = params.toString();
    const nextUrl = window.location.pathname + (nextSearch ? `?${nextSearch}` : "") + window.location.hash;
    window.history.replaceState(null, "", nextUrl);
  }, [staff, overview, search, openAddUser]);

  const activeUsers = useMemo(
    () => (overview ? overview.users.filter((u) => u.isActive) : []),
    [overview],
  );

  const headerStats = useMemo(() => {
    if (!overview) return null;
    const activeCompanyIds = new Set(activeUsers.map((u) => u.companyId).filter(Boolean));
    const activeOrgIds = new Set(activeUsers.map((u) => u.organizationId).filter(Boolean));
    return {
      people: activeUsers.length,
      companies: activeCompanyIds.size,
      orgs: activeOrgIds.size,
    };
  }, [overview, activeUsers]);

  const roleCounts = useMemo(() => {
    const counts = new Map<UserRoleKey, number>();
    for (const r of ROLE_ORDER) counts.set(r, 0);
    for (const u of activeUsers) counts.set(u.role, (counts.get(u.role) ?? 0) + 1);
    return counts;
  }, [activeUsers]);

  const attn = useMemo(
    () => (overview ? attentionItems(overview) : []),
    [overview],
  );

  const filtered = useMemo(
    () => (overview ? filterUsers(overview.users, filters) : []),
    [overview, filters],
  );

  const selectedUser = useMemo(
    () => (overview && selectedUserId ? overview.users.find((u) => u.id === selectedUserId) ?? null : null),
    [overview, selectedUserId],
  );

  const selectedCompany = useMemo<CompanyListItem | null>(() => {
    if (!overview || !selectedCompanyId) return null;
    return listCompaniesAndOrgs(overview, "", true).find((c) => c.id === selectedCompanyId) ?? null;
  }, [overview, selectedCompanyId]);

  const companiesTabCount = overview
    ? overview.companies.filter((c) => c.isActive).length + overview.organizations.length
    : 0;

  const handleAttentionAction = (action: AttentionAction) => {
    if (action.kind === "give_properties") {
      setSelectedUserId(action.userId);
      setOpenChecklistOnPanel(true);
    } else if (action.kind === "open_user") {
      setSelectedUserId(action.userId);
      setOpenChecklistOnPanel(false);
    } else if (action.kind === "filter_no_email") {
      setFilters((f) => ({ ...f, status: "active", noEmailOnly: true }));
    } else if (action.kind === "filter_must_change_password") {
      setFilters((f) => ({ ...f, status: "active", mustChangePasswordOnly: true }));
    } else if (action.kind === "add_user") {
      openAddUser();
    }
  };

  const handleAddPersonFromCompany = (item: CompanyListItem) => {
    setSelectedCompanyId(null);
    if (item.kind === "contractor") {
      openAddUser({ role: "contractor", companyId: item.id });
    } else if (item.kind === "management_company") {
      openAddUser({ role: "property_manager", companyId: item.id });
    } else {
      openAddUser({ role: "client_admin", organizationId: item.id });
    }
  };

  // Non-staff guard
  if (me && !staff) {
    return (
      <div className="usr-page" data-testid="users-forbidden">
        <Section title="Users" icon="users" tone="navy">
          <p className="usr-muted-p">This page is for VRTSync staff.</p>
          <div className="usr-mt-sm">
            <Link href="/" className="btn btn-primary btn-sm">Back to Dashboard</Link>
          </div>
        </Section>
      </div>
    );
  }

  return (
    <div className="usr-page" data-testid="page-users">
      <PageBand
        icon="users"
        kicker="PEOPLE"
        title="Users and companies"
        sub={
          headerStats && (
            <div className="usr-band-tags">
              <Tag>{plural(headerStats.people, "person", "people")}</Tag>
              <Tag>{plural(headerStats.companies, "company", "companies")}</Tag>
              <Tag>{plural(headerStats.orgs, "commercial client", "commercial clients")}</Tag>
            </div>
          )
        }
        actions={
          tab === "users" ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openAddUser()}
              data-testid="button-add-user"
            >
              + Add user
            </button>
          ) : tab === "companies" ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAddCompanyOpen(true)}
              data-testid="button-add-company-band"
            >
              + Add company
            </button>
          ) : undefined
        }
        data-testid="band-users"
      />

      {/* Tab strip */}
      <div className="usr-tabs" role="tablist" aria-label="Users and companies sections" data-testid="users-tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "users"}
          className={"usr-tab" + (tab === "users" ? " is-active" : "")}
          onClick={() => selectTab("users")}
          data-testid="tab-users"
        >
          <span>Users</span>
          {overview && <span className="usr-tab-pill">{activeUsers.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "companies"}
          className={"usr-tab" + (tab === "companies" ? " is-active" : "")}
          onClick={() => selectTab("companies")}
          data-testid="tab-companies"
        >
          <span>Companies</span>
          {overview && <span className="usr-tab-pill">{companiesTabCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "roles"}
          className={"usr-tab" + (tab === "roles" ? " is-active" : "")}
          onClick={() => selectTab("roles")}
          data-testid="tab-roles"
        >
          <span>Roles and access</span>
          <span className="usr-tab-pill">{ROLE_ORDER.length}</span>
        </button>
      </div>

      {overviewQuery.isError && (
        <Section title="Users" icon="alert" tone="red" data-testid="users-error">
          <p className="usr-muted-p">Users could not load.</p>
          <div className="usr-mt-sm">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void overviewQuery.refetch()}
              data-testid="button-retry-users"
            >
              Retry
            </button>
          </div>
        </Section>
      )}

      {overviewQuery.isLoading && (
        <Section title="People" icon="users" tone="teal" flush data-testid="users-loading">
          <div className="usr-skeleton-list" aria-busy="true" aria-label="Loading users">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="usr-skeleton-row">
                <div className="usr-skel-circle" />
                <div className="usr-skel-lines">
                  <div className="usr-skel-bar usr-skel-bar--w40" />
                  <div className="usr-skel-bar usr-skel-bar--w25" />
                </div>
                <div className="usr-skel-bar usr-skel-bar--w20" />
              </div>
            ))}
          </div>
        </Section>
      )}

      {overview && tab === "users" && (
        <>
          {attn.length > 0 && (
            <Section
              title="Needs attention"
              icon="alert"
              tone="amber"
              count={attn.length}
              data-testid="section-needs-attention"
            >
              <div className="usr-attn-list">
                {attn.map((item, idx) => (
                  <AttentionItem
                    key={item.id}
                    icon="alert"
                    tone="wait"
                    title={item.title}
                    detail={item.detail}
                    actions={
                      <button
                        type="button"
                        className={idx === 0 ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
                        onClick={() => handleAttentionAction(item.action)}
                        data-testid={`button-attn-${item.id}`}
                      >
                        {item.buttonLabel}
                      </button>
                    }
                    data-testid={`attn-${item.id}`}
                  />
                ))}
              </div>
            </Section>
          )}

          {/* Role filter chips */}
          <div className="usr-chips" role="group" aria-label="Filter by role" data-testid="role-chips">
            <button
              type="button"
              className={"usr-chip" + (filters.role === "" ? " is-active" : "")}
              onClick={() => setFilters((f) => ({ ...f, role: "" }))}
              data-testid="chip-role-all"
            >
              <span>All</span>
              <span className="usr-chip-count">{activeUsers.length}</span>
            </button>
            {ROLE_ORDER.map((r) => {
              const count = roleCounts.get(r) ?? 0;
              const selected = filters.role === r;
              return (
                <button
                  key={r}
                  type="button"
                  className={"usr-chip" + (selected ? " is-active" : "")}
                  onClick={() => setFilters((f) => ({ ...f, role: f.role === r ? "" : r }))}
                  data-testid={`chip-role-${r}`}
                >
                  <span className="usr-role-dot" style={{ background: roleColorVar(r) }} aria-hidden="true" />
                  <span>{roleLabel(r)}</span>
                  <span className={"usr-chip-count" + (count === 0 ? " is-zero" : "")}>{count}</span>
                </button>
              );
            })}
          </div>

          {/* Users list */}
          <Section
            title="People"
            icon="users"
            tone="teal"
            count={filtered.length}
            flush
            data-testid="section-users-list"
          >
            <div className="usr-filters" data-testid="users-filter-row">
              <div className="usr-filter-search">
                <Icon name="search" size={15} className="usr-filter-search-ico" />
                <input
                  type="search"
                  className="usr-input usr-input--search"
                  placeholder="Search name or email"
                  aria-label="Search name or email"
                  value={filters.search}
                  onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                  data-testid="input-search-users"
                />
              </div>

              <select
                className="usr-select usr-filter-select"
                aria-label="Filter by company or organization"
                value={filters.orgFilter}
                onChange={(e) => setFilters((f) => ({ ...f, orgFilter: e.target.value }))}
                data-testid="select-filter-company"
              >
                <option value="">All companies</option>
                {overview.companies.length > 0 && (
                  <optgroup label="Companies">
                    {overview.companies.map((c) => (
                      <option key={c.id} value={`company:${c.id}`}>
                        {c.name}{c.isActive ? "" : " (inactive)"}
                      </option>
                    ))}
                  </optgroup>
                )}
                {overview.organizations.length > 0 && (
                  <optgroup label="Commercial clients">
                    {overview.organizations.map((o) => (
                      <option key={o.id} value={`org:${o.id}`}>{o.name}</option>
                    ))}
                  </optgroup>
                )}
              </select>

              <select
                className="usr-select usr-filter-select"
                aria-label="Filter by property"
                value={filters.propertyId}
                onChange={(e) => setFilters((f) => ({ ...f, propertyId: e.target.value }))}
                data-testid="select-filter-property"
              >
                <option value="">All properties</option>
                {overview.communities.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>

              <select
                className="usr-select usr-filter-select usr-filter-select--sm"
                aria-label="Filter by status"
                value={filters.status}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, status: e.target.value as UserFilters["status"] }))
                }
                data-testid="select-filter-status"
              >
                <option value="active">Active</option>
                <option value="deactivated">Deactivated</option>
                <option value="all">Everyone</option>
              </select>

              {filters.noEmailOnly && (
                <button
                  type="button"
                  className="usr-filter-pill"
                  onClick={() => setFilters((f) => ({ ...f, noEmailOnly: false }))}
                  data-testid="pill-remove-no-email"
                >
                  <span>No email</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}

              {filters.mustChangePasswordOnly && (
                <button
                  type="button"
                  className="usr-filter-pill"
                  onClick={() => setFilters((f) => ({ ...f, mustChangePasswordOnly: false }))}
                  data-testid="pill-remove-pw-not-chosen"
                >
                  <span>Password not chosen</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>

            {filtered.length === 0 ? (
              <div className="usr-empty" data-testid="users-empty-state">
                {filters.role ? (
                  <>
                    <div className="usr-empty-title">No {roleLabel(filters.role)}s yet</div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        openAddUser({ role: filters.role });
                      }}
                      data-testid="button-empty-add-role"
                    >
                      + Add {roleLabel(filters.role)}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="usr-empty-title">Nobody matches</div>
                    <div className="usr-empty-sub">Try a different search or filter.</div>
                  </>
                )}
              </div>
            ) : (
              <>
                {/* Desktop & tablet table */}
                <div className="usr-table-wrap">
                  <table className="usr-table" data-testid="table-users">
                    <thead>
                      <tr>
                        <th>Person</th>
                        <th>Role</th>
                        <th>Company</th>
                        <th>Properties</th>
                        <th className="usr-col-desktop">Status</th>
                        <th className="usr-col-desktop">Added</th>
                        <th className="usr-col-open"><span className="sr-only">Open</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((u) => {
                        const prop = propertiesLabel(u);
                        return (
                          <tr
                            key={u.id}
                            className={"usr-row" + (u.isActive ? "" : " is-inactive")}
                            onClick={() => {
                              setSelectedUserId(u.id);
                              setOpenChecklistOnPanel(false);
                            }}
                            data-testid={`row-user-${u.id}`}
                          >
                            <td>
                              <div className="usr-person-cell">
                                <span
                                  className="usr-avatar"
                                  style={{ background: avatarColor(u.id) }}
                                  aria-hidden="true"
                                >
                                  {initials(u.displayName || u.username)}
                                </span>
                                <div className="usr-person-copy">
                                  <div className="usr-person-name">
                                    <span>{u.displayName}</span>
                                    {u.mustChangePassword && (
                                      <span className="usr-temp-tag">Temporary password</span>
                                    )}
                                  </div>
                                  <div className="usr-person-user">{u.username}</div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span
                                className="usr-role-badge"
                                style={{ ["--role-color" as string]: roleColorVar(u.role) }}
                              >
                                <span className="usr-role-dot" aria-hidden="true" />
                                {roleLabel(u.role)}
                              </span>
                            </td>
                            <td className="usr-company-cell">
                              {u.companyName ?? u.organizationName ?? "—"}
                            </td>
                            <td>
                              <div className={"usr-prop-primary" + (prop.amber ? " is-amber" : "")}>
                                {prop.primary}
                              </div>
                              {prop.secondary && (
                                <div className="usr-prop-secondary">{prop.secondary}</div>
                              )}
                            </td>
                            <td className="usr-col-desktop">
                              <span className={"usr-status" + (u.isActive ? " is-active" : " is-inactive")}>
                                {u.isActive ? "Active" : "Deactivated"}
                              </span>
                            </td>
                            <td className="usr-col-desktop usr-added-cell">
                              {formatAddedDate(u.createdAt)}
                            </td>
                            <td className="usr-col-open">
                              <button
                                type="button"
                                className="usr-open-btn"
                                aria-label={`Open ${u.displayName}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedUserId(u.id);
                                  setOpenChecklistOnPanel(false);
                                }}
                              >
                                ›
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Phone cards (< 600px) */}
                <div className="usr-cards" data-testid="cards-users">
                  {filtered.map((u) => {
                    const prop = propertiesLabel(u);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        className={"usr-card" + (u.isActive ? "" : " is-inactive")}
                        onClick={() => {
                          setSelectedUserId(u.id);
                          setOpenChecklistOnPanel(false);
                        }}
                        data-testid={`card-user-${u.id}`}
                      >
                        <div className="usr-card-top">
                          <span
                            className="usr-avatar"
                            style={{ background: avatarColor(u.id) }}
                            aria-hidden="true"
                          >
                            {initials(u.displayName || u.username)}
                          </span>
                          <div className="usr-card-main">
                            <div className="usr-person-name">
                              <span>{u.displayName}</span>
                              {!u.isActive && <span className="usr-tag usr-tag--muted">Deactivated</span>}
                              {u.mustChangePassword && <span className="usr-temp-tag">Temporary password</span>}
                            </div>
                            <div className="usr-person-user">{u.username}</div>
                          </div>
                          <span className="usr-card-chev" aria-hidden="true">›</span>
                        </div>
                        <div className="usr-card-meta">
                          <span
                            className="usr-role-badge"
                            style={{ ["--role-color" as string]: roleColorVar(u.role) }}
                          >
                            <span className="usr-role-dot" aria-hidden="true" />
                            {roleLabel(u.role)}
                          </span>
                          {(u.companyName || u.organizationName) && (
                            <span className="usr-card-company">{u.companyName ?? u.organizationName}</span>
                          )}
                        </div>
                        <div className={"usr-card-props" + (prop.amber ? " is-amber" : "")}>
                          {prop.primary}
                          {prop.secondary ? ` · ${prop.secondary}` : ""}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </Section>
        </>
      )}

      {overview && tab === "companies" && (
        <CompaniesTab
          overview={overview}
          onOpenCompany={(id) => setSelectedCompanyId(id)}
          onAddCompany={() => setAddCompanyOpen(true)}
        />
      )}

      {overview && tab === "roles" && (
        <RolesTab
          overview={overview}
          onAddRole={(r) => {
            selectTab("users");
            openAddUser({ role: r });
          }}
          onSeeRole={(r) => {
            setFilters((f) => ({ ...f, role: r, status: "active" }));
            selectTab("users");
          }}
        />
      )}

      {overview && selectedUser && me && (
        <PersonPanel
          user={selectedUser}
          meId={me.user.id}
          overview={overview}
          initialOpenChecklist={openChecklistOnPanel}
          onClose={() => {
            setSelectedUserId(null);
            setOpenChecklistOnPanel(false);
          }}
          notify={notify}
        />
      )}

      {overview && selectedCompany && (
        <CompanyPanel
          item={selectedCompany}
          overview={overview}
          onClose={() => setSelectedCompanyId(null)}
          onOpenUser={(userId) => {
            setSelectedCompanyId(null);
            selectTab("users");
            setSelectedUserId(userId);
            setOpenChecklistOnPanel(false);
          }}
          onAddPerson={handleAddPersonFromCompany}
          notify={notify}
        />
      )}

      {overview && addCompanyOpen && (
        <AddCompany
          onClose={() => setAddCompanyOpen(false)}
          onCreated={(created) => {
            setAddCompanyOpen(false);
            selectTab("companies");
            setSelectedCompanyId(created.id);
          }}
          onOpenCompany={(id) => {
            setAddCompanyOpen(false);
            selectTab("companies");
            setSelectedCompanyId(id);
          }}
          notify={notify}
        />
      )}

      {overview && addOpen && (
        <AddUser
          overview={overview}
          initialCommunityId={initialCommunity}
          initialRole={addInitialRole}
          initialCompanyId={addInitialCompanyId}
          initialOrganizationId={addInitialOrgId}
          onClose={() => setAddOpen(false)}
          notify={notify}
        />
      )}

      {toast && (
        <div className="usr-toast" role="status" aria-live="polite" data-testid="users-toast">
          {toast}
        </div>
      )}
    </div>
  );
}
