import { useState, useEffect, type ReactNode } from "react";
import { useSearch, Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { roleLabel } from "@workspace/roles";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { PropertyBadge } from "../ui/PropertyBadge";
import { Icon } from "../shell/icons";
import { LimitWindow } from "../synchub/LimitWindow";
import { useUsersOverview, USERS_OVERVIEW_KEY } from "../users/useUsers";
import {
  useStaff,
  type Detail,
  type Step,
  order,
  labels,
  icons,
  detailUrl,
  setupUrl,
  date,
  subtitle,
  stages,
} from "../staff/model";
import { Progress, State } from "../staff/Common";
import {
  CommunityPanel,
  changeStage,
  stageError,
} from "../staff/CommunityPanel";
import { Choose, MapLines, Upload } from "../staff/Actions";
const hints = {
  details: "Check the address and who manages this property.",
  map: "Map at least one layer and mark any unused layers as not needed.",
  contractor:
    "Give an active contractor company and its Account Manager access.",
  contract:
    "Add an active contract with dates, a contractor company and at least one service.",
  people:
    "Add an HOA Admin and a Property Manager unless the HOA manages itself.",
  documents: "Upload any useful property files here.",
  first_sign_in:
    "Check whether an HOA Admin or Property Manager has used VRTSync since being added.",
  live: "Finish the five required steps before moving this community to Live.",
};
export default function Onboarding({ id }: { id: string }) {
  const q = useStaff<Detail>("communities/" + encodeURIComponent(id)),
    u = useUsersOverview(true),
    cache = useQueryClient(),
    params = new URLSearchParams(useSearch());
  const [modal, set] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function refresh() {
    await Promise.all(
      [["staff"], USERS_OVERVIEW_KEY].map((queryKey) =>
        cache.invalidateQueries({ queryKey }),
      ),
    );
  }
  useEffect(() => {
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [cache]);
  const r = q.data,
    overview = u.data;
  if (!r || !overview || q.error || u.error)
    return (
      <State
        error={q.isError || u.isError}
        retry={() => {
          void q.refetch();
          void u.refetch();
        }}
      />
    );
  const live = r.stage === "live",
    steps = r.steps,
    step = order.find((k) => k === params.get("step")) ?? r.next,
    index = order.indexOf(step);
  const url = (k: Step) => setupUrl(id) + "?step=" + k;
  const status = (k: Step) =>
    k === "live"
      ? live
        ? "Done"
        : "Not started"
      : steps[k].state === "done"
        ? "Done"
        : order.indexOf(k) >= 5
          ? "Optional"
          : steps[k].state === "started"
            ? "In progress"
            : "Not started";
  const line = (
    key: string,
    title: string,
    done: boolean,
    detail: string,
    action?: ReactNode,
  ) => (
    <div key={key} className="st-line" data-testid={"part-" + key}>
      <span>
        <b>
          {done ? "✓" : "○"} {title}
        </b>
        <small>{detail}</small>
      </span>
      {!live && action}
    </div>
  );
  const button = (test: string, name: string, key: string) => (
    <button
      className="btn btn-secondary"
      data-testid={test}
      onClick={() => set(key)}
    >
      {name}
    </button>
  );
  const link = (test: string, name: string, path: string) => (
    <Link className="btn btn-secondary" data-testid={test} href={path}>
      {name}
    </Link>
  );
  const add = (role: string) =>
    link(
      "add-" + role,
      "Add",
      `/users?add=1&community=${encodeURIComponent(id)}&role=${role}`,
    );
  const manage = (uid: string, reset = false) =>
    link(
      (reset ? "password-" : "manage-") + uid,
      reset ? "Set temporary password" : "Manage",
      "/users?person=" + encodeURIComponent(uid),
    );
  const members = overview.users.filter(
    (p) =>
      p.isActive &&
      (p.role === "hoa_admin" || p.role === "hoa_member"
        ? p.hoaCommunityId === id
        : p.properties.some((c) => c.id === id)),
  );
  const companies = overview.companies.filter(
    (c) =>
      c.isActive &&
      c.kind === "contractor" &&
      (members.some((p) => p.companyId === c.id) ||
        steps.contract.contracts.some((d) => d.contractorCompanyId === c.id)),
  );
  const close = () => set("");
  async function launch(row: Detail) {
    wait(true);
    fail("");
    try {
      await changeStage(row, "live");
    } catch (e) {
      fail(stageError(e));
    } finally {
      await refresh();
      wait(false);
    }
  }
  let body: ReactNode;
  switch (step) {
    case "details":
      body = (
        <>
          {line(
            "address",
            "Name and address",
            !!(r.name && r.address && r.city),
            [
              r.name,
              r.address || "Street address missing",
              r.city || "City missing",
            ].join(", "),
            button("edit-address", "Edit", "edit"),
          )}
          {line(
            "company",
            "Management company",
            !!(r.selfManaged || r.managementCompany),
            r.selfManaged
              ? "The HOA manages itself"
              : r.managementCompany || "Not chosen",
            button("edit-company", "Edit", "edit"),
          )}
          {line(
            "limit",
            "Approval limit",
            true,
            `$${(r.approvalLimitCents / 100).toFixed(2)}`,
            button("edit-limit", "Change", "limit"),
          )}
          {line(
            "crm",
            "CRM record (optional)",
            !!r.profile.crmUrl,
            r.profile.crmUrl || "Not linked",
            button("edit-crm", "Edit", "edit"),
          )}
        </>
      );
      break;
    case "map":
      body = <MapLines row={r} refresh={refresh} />;
      break;
    case "contractor": {
      const managers = r.mainContacts.filter(
        (p) => p.role === "contractor_manager" && p.contractor,
      );
      body = (
        <>
          {line(
            "contractor",
            "Contractor company",
            steps.contractor.company,
            companies.map((c) => c.name).join(", ") || "Not chosen",
            <>
              {companies.map((c) => (
                <span key={c.id}>
                  {link(
                    "company-" + c.id,
                    "Manage",
                    "/users?tab=companies&company=" + encodeURIComponent(c.id),
                  )}
                </span>
              ))}
              {button("choose", "Choose", "choose")}
            </>,
          )}
          {line(
            "manager",
            "Account Manager",
            steps.contractor.accountManager,
            managers.map((p) => p.displayName || p.username).join(", ") ||
              "No Account Manager yet",
            managers.length
              ? managers.map((p) => <span key={p.id}>{manage(p.id)}</span>)
              : add("contractor_manager"),
          )}
        </>
      );
      break;
    }
    case "contract": {
      const contracts = steps.contract.contracts;
      body = (
        <>
          {contracts.length ? (
            contracts.map((c) => (
              <div key={c.id}>
                <h3>{c.title}</h3>
                {line(
                  "dates-" + c.id,
                  "Contract dates",
                  !!c.startDate && c.endDate >= c.startDate && c.contractor,
                  `${c.startDate || "Missing start"} to ${c.endDate || "Missing end"} · ${c.contractor ? c.companyName : "Active contractor missing"}`,
                  link(
                    "edit-" + c.id,
                    "Edit",
                    `/schedule/contract/${encodeURIComponent(c.id)}/edit`,
                  ),
                )}
                {line(
                  "services-" + c.id,
                  "Services",
                  !!c.services,
                  `${c.services} services`,
                  link(
                    "services-" + c.id,
                    "Edit",
                    `/schedule/contract/${encodeURIComponent(c.id)}/edit`,
                  ),
                )}
                {line(
                  "pdf-" + c.id,
                  "Signed PDF (optional)",
                  c.hasPdf,
                  c.hasPdf ? "Attached" : "Not attached",
                  <a
                    className="btn btn-secondary"
                    data-testid={"pdf-" + c.id}
                    href="/web/admin/contracts"
                  >
                    {c.hasPdf ? "View PDF" : "Upload PDF"}
                  </a>,
                )}
              </div>
            ))
          ) : (
            <>
              {line(
                "dates",
                "Contract dates",
                false,
                "No active contract yet. Add dates and a contractor.",
              )}
              {line(
                "services",
                "Services",
                false,
                "Add at least one service to the contract.",
              )}
              {line("pdf", "Signed PDF (optional)", false, "Not attached")}
            </>
          )}
          {!live && (
            <a
              className="btn btn-primary"
              href="/web/admin/contracts"
              data-testid="new-contract"
            >
              New contract
            </a>
          )}
        </>
      );
      break;
    }
    case "people":
      body = ["hoa_admin", "property_manager", "hoa_member"].map((role) => {
        const people = members.filter((m) => m.role === role),
          skip = role === "property_manager" && r.selfManaged;
        return line(
          role,
          role === "hoa_member" ? "Board Members (optional)" : roleLabel(role),
          skip || !!people.length,
          skip
            ? "Not needed: this HOA manages itself"
            : people.map((p) => p.displayName || p.username).join(", ") ||
                "Nobody added",
          !skip && (
            <>
              {people.map((p) => (
                <span key={p.id}>{manage(p.id)}</span>
              ))}
              {(!people.length ||
                (role === "hoa_member" && people.length < 4)) &&
                add(role)}
            </>
          ),
        );
      });
      break;
    case "documents":
      body = line(
        "files",
        "Documents",
        !!steps.documents.files,
        `${steps.documents.files} files`,
        <Upload row={r} refresh={refresh} />,
      );
      break;
    case "first_sign_in":
      body = r.mainContacts.length ? (
        r.mainContacts.map((p) =>
          line(
            p.id,
            `${p.displayName || p.username} · ${roleLabel(p.role)}`,
            !!p.lastActiveAt,
            p.lastActiveAt
              ? "Active " + date(p.lastActiveAt)
              : "Hasn't signed in yet",
            manage(p.id, true),
          ),
        )
      ) : (
        <p>No main contacts yet.</p>
      );
      break;
    case "live":
      body = (
        <>
          {order.map(
            (k) =>
              k !== "live" &&
              line(
                k,
                labels[k],
                status(k) === "Done",
                status(k),
                status(k) !== "Done" && link("goto-" + k, "Go to it", url(k)),
              ),
          )}
          {!live && (
            <button
              className="btn btn-primary"
              data-testid="mark-live"
              disabled={busy || r.stepsDone !== 5}
              onClick={() => launch(r)}
            >
              Mark as live
            </button>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      );
  }
  return (
    <div className="st-page">
      <PageBand
        iconNode={<PropertyBadge {...r} size={46} />}
        kicker="ONBOARDING"
        title={r.name}
        tag={stages[r.stage]}
        sub={subtitle(r)}
        actions={
          <>
            {link("back-home", "Home", "/")}
            <a
              className="btn btn-primary"
              href={detailUrl(id)}
              data-testid="community-view"
            >
              Community view
            </a>
          </>
        }
      />
      {live && (
        <p role="status">
          {r.profile.liveAt
            ? `This community went live ${date(r.profile.liveAt)}.`
            : "This community is live."}
        </p>
      )}
      <div className="st-columns">
        <Section title="Profile" icon="building">
          <Progress n={r.stepsDone} />
          <nav className="st-steps">
            {order.map((k) => (
              <Link
                key={k}
                data-testid={"step-" + k}
                aria-current={step === k ? "step" : undefined}
                href={url(k)}
              >
                <Icon name={status(k) === "Done" ? "tick" : icons[k]} />
                <span>
                  {labels[k]}
                  <small>{status(k)}</small>
                </span>
              </Link>
            ))}
          </nav>
        </Section>
        <Section title={labels[step]} icon={icons[step]} tone="navy">
          <p>{hints[step]}</p>
          {body}
          <div className="st-actions">
            {index > 0 && link("step-back", "Back", url(order[index - 1]))}
            {index < 7 &&
              link(
                "step-next",
                "Next: " + labels[order[index + 1]],
                url(order[index + 1]),
              )}
          </div>
        </Section>
      </div>
      {!live && modal === "edit" && <CommunityPanel row={r} close={close} />}
      {!live && modal === "choose" && (
        <Choose row={r} refresh={refresh} overview={overview} close={close} />
      )}
      {!live && modal === "limit" && (
        <LimitWindow
          community={r}
          staff
          close={close}
          done={() => {
            close();
            void refresh();
          }}
        />
      )}
    </div>
  );
}
