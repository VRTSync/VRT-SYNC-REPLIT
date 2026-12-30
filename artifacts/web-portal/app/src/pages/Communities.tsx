import { useEffect, useState } from "react";
import { useSearch, useLocation } from "wouter";
import { PageBand } from "../ui/PageBand";
import { PropertyBadge } from "../ui/PropertyBadge";
import { useUsersOverview } from "../users/useUsers";
import { mapPicture } from "../dashboard/summary";
import { useMapConfig } from "../dashboard/useDashboard";
import { storageGet, storageSet } from "../storage";
import {
  type Row,
  useStaff,
  stages,
  subtitle,
  date,
  detailUrl,
  setupUrl,
} from "../staff/model";
import { State, Place } from "../staff/Common";
import { useStartOnboarding } from "../staff/CommunityPanel";
const href = (r: Row) =>
  r.stage === "setup" ? "/app" + setupUrl(r.id) : detailUrl(r.id) + window.location.search;
const problems = (r: Row) =>
  r.stage === "setup"
    ? `${r.stepsDone} of 5 steps`
    : r.problemCount
      ? `${r.problemCount} to look at`
      : "None";
const columns = [
  "Community",
  "Status",
  "Problems",
  "Open work",
  "Services done",
  "Mapped items",
  "People",
  "Last active",
];
const metrics = (r: Row) => [
  r.openWorkOrders,
  `${r.servicesDone} of ${r.servicesCounted}`,
  r.mappedItems,
  r.people,
  date(r.lastActiveAt),
];
function download(rows: Row[]) {
  const quote = (v: string | number) =>
    '"' +
    String(v)
      .replace(/^(?=\s*[=+@-])/, "'")
      .replaceAll('"', '""') +
    '"';
  const csv = [
    ["Community", "City", "Management company", ...columns.slice(1)],
    ...rows.map((r) => [
      r.name,
      r.city ?? "",
      r.selfManaged ? "Self managed" : (r.managementCompany ?? ""),
      stages[r.stage],
      problems(r),
      ...metrics(r),
    ]),
  ]
    .map((line) => line.map(quote).join(","))
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = `vrtsync-communities-${new Date().toLocaleDateString("sv-SE")}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function Card({ r, token }: { r: Row; token: string }) {
  const src = mapPicture(r.bounds, token);
  return (
    <a className="d-property" data-testid={"card-" + r.id} href={href(r)}>
      <span className="d-picture">
        {src && (
          <img
            loading="lazy"
            alt=""
            src={src}
            onError={(e) => (e.currentTarget.hidden = true)}
          />
        )}
        <span className={"d-pill " + (r.problemCount ? "urgent" : "clear")}>
          {r.problemCount ? problems(r) : stages[r.stage]}
        </span>
      </span>
      <span className="d-place">
        <PropertyBadge {...r} size={46} />
        <span className="d-copy">
          <b>{r.name}</b>
          <small>{subtitle(r)}</small>
        </span>
      </span>
      <span className="d-figures">
        <span>
          <b>{r.openWorkOrders}</b> open work orders
        </span>
        <span>
          <b>{r.mappedItems}</b> mapped items
        </span>
      </span>
      <span className="d-foot">
        Last active: {date(r.lastActiveAt)}
        <strong>Open ›</strong>
      </span>
    </a>
  );
}
export default function Communities() {
  const start = useStartOnboarding();
  const q = useStaff<Row[]>("communities"),
    users = useUsersOverview(true),
    search = useSearch(),
    [, go] = useLocation(),
    params = new URLSearchParams(search);
  const [all, setAll] = useState(false),
    [cards, setCards] = useState(() => storageGet("staff-view") === "cards"),
    [phone, setPhone] = useState(() => matchMedia("(max-width:599px)").matches);
  useEffect(() => {
    const mq = matchMedia("(max-width:599px)"),
      update = () => setPhone(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => setAll(false), [search]);
  const token = useMapConfig(phone || cards).data?.mapboxToken ?? "";
  const query = params.get("q") ?? "",
    term = query.trim().toLowerCase(),
    stage = Object.keys(stages).find((k) => k === params.get("stage")) ?? "all",
    company = params.get("company") || "",
    sort = params.get("sort") || "name";
  function filter(k: string, v: string) {
    if (v) params.set(k, v);
    else params.delete(k);
    go("/communities" + (params.size ? "?" + params : ""), {
      replace: k === "q",
    });
  }
  if (!q.data || q.error || !users.data || users.error)
    return (
      <State
        error={q.isError || users.isError}
        retry={() => {
          void q.refetch();
          void users.refetch();
        }}
      />
    );
  const matches = new Set<string>();
  if (term)
    for (const u of users.data.users) {
      if (
        !u.isActive ||
        ![u.displayName, u.username].some((v) =>
          v?.toLowerCase().includes(term),
        )
      )
        continue;
      if (u.role === "hoa_admin" && u.hoaCommunityId)
        matches.add(u.hoaCommunityId);
      if (["property_manager", "contractor_manager"].includes(u.role))
        for (const p of u.properties) matches.add(p.id);
    }
  const base = q.data.filter(
    (r) =>
      (!company ||
        (r.selfManaged ? "self" : r.managementCompanyId) === company) &&
      (!term ||
        matches.has(r.id) ||
        [r.name, r.city, r.managementCompany].some((v) =>
          v?.toLowerCase().includes(term),
        )),
  );
  const score = (r: Row) =>
    sort === "work"
      ? r.openWorkOrders
      : sort === "problems"
        ? r.problemCount
        : sort === "active" && r.lastActiveAt
          ? Date.parse(r.lastActiveAt)
          : 0;
  const rows = base
    .filter((r) => stage === "all" || stage === r.stage)
    .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  const shown = rows.slice(0, all ? undefined : 30);
  const companies = new Map(
    q.data.flatMap((r) =>
      r.managementCompanyId && r.managementCompany
        ? [[r.managementCompanyId, r.managementCompany] as const]
        : [],
    ),
  );
  return (
    <div className="st-page">
      <PageBand
        icon="building"
        kicker="VRTSYNC STAFF"
        title="Communities"
        sub="Every community in VRTSync."
        actions={
          <>
            <button
              className="btn btn-secondary"
              data-testid="download-list"
              onClick={() => download(rows)}
            >
              Download list
            </button>
            {start.button}
          </>
        }
      />
      {start.panel}
      <div className="st-list">
        <div className="st-tools">
          <input
            type="search"
            aria-label="Search communities"
            placeholder="Search communities or contacts"
            data-testid="community-search"
            value={query}
            onChange={(e) => filter("q", e.target.value)}
          />
          {Object.entries({ all: "All", ...stages }).map(([k, v]) => (
            <button
              className="usr-chip"
              key={k}
              aria-pressed={stage === k}
              data-testid={"filter-" + k}
              onClick={() => filter("stage", k === "all" ? "" : k)}
            >
              {v}{" "}
              {k === "all"
                ? base.length
                : base.filter((r) => r.stage === k).length}
            </button>
          ))}
          <select
            aria-label="Management company"
            data-testid="filter-company"
            value={company}
            onChange={(e) => filter("company", e.target.value)}
          >
            <option value="">All management companies</option>
            <option value="self">Self managed</option>
            {[...companies]
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
          <select
            aria-label="Sort by"
            data-testid="community-sort"
            value={sort}
            onChange={(e) => filter("sort", e.target.value)}
          >
            <option value="name">Name</option>
            <option value="work">Most open work</option>
            <option value="problems">Most problems</option>
            <option value="active">Last active</option>
          </select>
          {!phone && (
            <span style={{ display: "flex", flex: "none", gap: 6 }}>
            {["List", "Cards"].map((v) => (
              <button
                key={v}
                className="usr-chip"
                data-testid={"view-" + v}
                aria-pressed={cards === (v === "Cards")}
                onClick={() => {
                  storageSet("staff-view", v.toLowerCase());
                  setCards(v === "Cards");
                }}
              >
                {v}
              </button>
            ))}
            </span>
          )}
        </div>
        {!rows.length ? (
          <p className="usr-empty">
            {q.data.length
              ? "No communities match these filters."
              : "No communities yet."}
          </p>
        ) : cards || phone ? (
          <div className="d-properties st-grid">
            {shown.map((r) => (
              <Card key={r.id} r={r} token={token} />
            ))}
          </div>
        ) : (
          <div className="st-scroll">
            <table>
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={r.id}
                    data-testid={"row-" + r.id}
                    onClick={(e) => {
                      if (!(e.target as Element).closest("a"))
                        location.assign(href(r));
                    }}
                  >
                    <td>
                      <a data-testid={"open-" + r.id} href={href(r)}>
                        <Place row={r} />
                      </a>
                    </td>
                    <td>
                      <span className={"st-tag " + r.stage}>
                        {stages[r.stage]}
                      </span>
                    </td>
                    <td className={r.worstColor ?? ""}>{problems(r)}</td>
                    {metrics(r).map((v, i) => (
                      <td key={i}>{v}</td>
                    ))}
                    <td>›</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!all && rows.length > 30 && (
          <button
            className="d-more"
            data-testid="show-rest"
            onClick={() => setAll(true)}
          >
            Show the rest
          </button>
        )}
      </div>
    </div>
  );
}
