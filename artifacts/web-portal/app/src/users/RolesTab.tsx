import { useMemo } from "react";
import { roleLabel } from "@workspace/roles";
import { initials } from "../session";
import { Icon, type IconName } from "../shell/icons";
import { PageLabel } from "../ui/PageLabel";
import { Section } from "../ui/Section";
import { avatarColor, type OverviewUser, type UsersOverview } from "./model";
import {
  CAPABILITIES,
  ROLE_META,
  ROLE_ORDER,
  ROLE_SIDE_ORDER,
  roleColorVar,
  type CapabilityCell,
  type UserRoleKey,
} from "./roles";

interface Props {
  overview: UsersOverview;
  onAddRole: (role: UserRoleKey) => void;
  onSeeRole: (role: UserRoleKey) => void;
}

const ENFORCED_RULES: { icon: IconName; text: string }[] = [
  { icon: "building", text: "One HOA Admin per property, and 4 Board Members. Staff can change the 4 for one property in its Settings." },
  { icon: "briefcase", text: "An Account Manager must belong to a contractor company." },
  { icon: "users", text: "Property Managers belong only to management companies; Account Managers and Crew Supervisors only to contractor companies." },
  { icon: "dollar", text: "Crew Supervisors never see prices or invoice amounts." },
  { icon: "eye", text: "Board Members are read-only." },
  { icon: "logout", text: "Changing someone's role, password or status signs them out everywhere." },
  { icon: "lock", text: "Passwords: at least 12 characters, not a common one, not the same as the email." },
];

function renderCapabilityCell(val: CapabilityCell | undefined, role: UserRoleKey) {
  if (val === true) {
    return (
      <span
        className="usr-cap-tick"
        style={{ color: roleColorVar(role) }}
        aria-label="Yes"
      >
        <Icon name="tick" size={16} />
      </span>
    );
  }
  if (val === "never") {
    return <span className="usr-cap-pill usr-cap-pill--never">Never</span>;
  }
  if (typeof val === "string" && val.length > 0) {
    return <span className="usr-cap-pill">{val}</span>;
  }
  return <span className="usr-cap-dash" aria-label="No">—</span>;
}

export default function RolesTab({ overview, onAddRole, onSeeRole }: Props) {
  const activeByRole = useMemo(() => {
    const map = new Map<UserRoleKey, OverviewUser[]>();
    for (const r of ROLE_ORDER) map.set(r, []);
    for (const u of overview.users) {
      if (!u.isActive) continue;
      const list = map.get(u.role);
      if (list) list.push(u);
    }
    return map;
  }, [overview.users]);

  return (
    <div className="usr-tab-body" data-testid="tab-panel-roles">
      <p className="usr-tab-intro">
        Every role, what it's for, and exactly what it can see and do. This is what the app enforces
        today; nothing here is a setting.
      </p>

      {/* At a glance */}
      <Section title="At a glance" icon="grid" tone="teal" flush data-testid="section-roles-matrix">
        <div className="usr-matrix-scroll">
          <table className="usr-matrix-table" data-testid="table-capabilities">
            <thead>
              <tr>
                <th className="usr-matrix-sticky">Capability</th>
                {ROLE_ORDER.map((r) => {
                  const count = activeByRole.get(r)?.length ?? 0;
                  return (
                    <th key={r} className="usr-matrix-role-th">
                      <div className="usr-matrix-role-hd">
                        <span
                          className="usr-role-dot"
                          style={{ background: roleColorVar(r) }}
                          aria-hidden="true"
                        />
                        <span>{roleLabel(r)}</span>
                        <span className={"usr-chip-count" + (count === 0 ? " is-zero" : "")}>
                          {count}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {CAPABILITIES.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className="usr-matrix-sticky usr-matrix-cap">
                    {row.label}
                  </th>
                  {ROLE_ORDER.map((r) => (
                    <td key={r} className="usr-matrix-cell">
                      {renderCapabilityCell(row.values[r], r)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Role cards grouped by ROLE_SIDE_ORDER */}
      {ROLE_SIDE_ORDER.map((side) => {
        const roles = ROLE_ORDER.filter((r) => ROLE_META[r].side === side);
        return (
          <div key={side} className="usr-role-side-block">
            <PageLabel count={roles.length}>{side}</PageLabel>
            <div className="usr-ref-grid">
              {roles.map((r) => {
                const meta = ROLE_META[r];
                const people = activeByRole.get(r) ?? [];
                const visibleAvatars = people.slice(0, 4);
                return (
                  <div
                    key={r}
                    className="usr-ref-card"
                    style={{ ["--role-color" as string]: roleColorVar(r) }}
                    data-testid={`role-ref-card-${r}`}
                  >
                    <div className="usr-ref-card-body">
                      <div className="usr-ref-card-head">
                        <span
                          className="usr-role-badge"
                          style={{ ["--role-color" as string]: roleColorVar(r) }}
                        >
                          <span className="usr-role-dot" aria-hidden="true" />
                          {roleLabel(r)}
                        </span>

                        <div className="usr-ref-people">
                          {people.length === 0 ? (
                            <span className="usr-amber-text usr-ref-nobody">Nobody yet</span>
                          ) : (
                            <>
                              <span className="usr-ref-avatars">
                                {visibleAvatars.map((u) => (
                                  <span
                                    key={u.id}
                                    className="usr-avatar usr-avatar--xs"
                                    style={{ background: avatarColor(u.id) }}
                                    title={u.displayName}
                                    aria-hidden="true"
                                  >
                                    {initials(u.displayName || u.username)}
                                  </span>
                                ))}
                              </span>
                              <span className="usr-ref-count">
                                {people.length} {people.length === 1 ? "person" : "people"}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="usr-ref-who">{meta.who}</div>

                      <dl className="usr-ref-dl">
                        <div className="usr-ref-row">
                          <dt>
                            <Icon name="briefcase" size={14} />
                            <span>Belongs to</span>
                          </dt>
                          <dd>{meta.belongsTo}</dd>
                        </div>
                        <div className="usr-ref-row">
                          <dt>
                            <Icon name="building" size={14} />
                            <span>Properties</span>
                          </dt>
                          <dd>{meta.properties}</dd>
                        </div>
                        <div className="usr-ref-row">
                          <dt>
                            <Icon name="eye" size={14} />
                            <span>Can see</span>
                          </dt>
                          <dd>{meta.sees}</dd>
                        </div>
                        <div className="usr-ref-row">
                          <dt>
                            <Icon name="check" size={14} />
                            <span>Can do</span>
                          </dt>
                          <dd>{meta.does}</dd>
                        </div>
                        <div className="usr-ref-row">
                          <dt>
                            <Icon name="smartphone" size={14} />
                            <span>Signs in to</span>
                          </dt>
                          <dd>{meta.signsIn}</dd>
                        </div>
                      </dl>
                    </div>

                    <div className="usr-ref-card-foot">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onAddRole(r)}
                        data-testid={`button-ref-add-${r}`}
                      >
                        + Add {roleLabel(r)}
                      </button>
                      {people.length > 0 && (
                        <button
                          type="button"
                          className="usr-link-btn"
                          onClick={() => onSeeRole(r)}
                          data-testid={`button-ref-see-${r}`}
                        >
                          {people.length === 1 ? "See them" : `See all ${people.length}`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* Rules the app enforces */}
      <Section title="Rules the app enforces" icon="lock" tone="navy" data-testid="section-enforced-rules">
        <div className="usr-rules-grid">
          {ENFORCED_RULES.map((rule) => (
            <div key={rule.text} className="usr-rule-item">
              <span className="usr-rule-ico" aria-hidden="true">
                <Icon name={rule.icon} size={15} />
              </span>
              <span className="usr-rule-text">{rule.text}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
