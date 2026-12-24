import {CrewSwitch} from "./CrewSwitch";
import { useMemo, useRef, useState } from "react";
import { roleLabel } from "@workspace/roles";
import { initials } from "../session";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { Icon } from "../shell/icons";
import { Section } from "../ui/Section";
import { Tag } from "../ui/Tag";
import {
  avatarColor,
  companyKindLabel,
  companyStats,
  type CompanyListItem,
  type UsersOverview,
} from "./model";
import { roleColorVar } from "./roles";
import { parseCompanyConflict, usePatchCompany, type CompanyConflictMatch } from "./useUsers";

interface Props {
  item: CompanyListItem;
  overview: UsersOverview;
  onClose: () => void;
  onOpenUser: (userId: string) => void;
  onAddPerson: (item: CompanyListItem) => void;
  notify: (msg: string) => void;
}

export default function CompanyPanel({
  item,
  overview,
  onClose,
  onOpenUser,
  onAddPerson,
  notify,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(ref, onClose, true);

  const patchCompany = usePatchCompany();
  const stats = useMemo(() => companyStats(overview, item.id), [overview, item.id]);

  // Rename state
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(item.name);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renameMatches, setRenameMatches] = useState<CompanyConflictMatch[]>([]);

  // Deactivate state
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const isOrg = item.kind === "organization";
  const activeCount = item.activeUserCount ?? stats.activeUsers.length;
  const currentContracts = item.currentContractCount ?? 0;
  const deactivateReason =
    activeCount > 0
      ? "Deactivate its people first"
      : currentContracts > 0
      ? "It still holds current contracts"
      : null;

  const handleRename = async () => {
    setRenameError(null);
    setRenameMatches([]);
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setRenameError("Enter a company name.");
      return;
    }
    try {
      await patchCompany.mutateAsync({ id: item.id, name: trimmed });
      setRenaming(false);
      notify(`Renamed to ${trimmed}`);
    } catch (err) {
      const parsed = parseCompanyConflict(err);
      setRenameError(parsed.message);
      setRenameMatches(parsed.matches);
    }
  };

  const handleStatusChange = async (isActive: boolean) => {
    setStatusError(null);
    try {
      await patchCompany.mutateAsync({ id: item.id, isActive });
      setConfirmDeactivate(false);
      notify(isActive ? `${item.name} reactivated` : `${item.name} deactivated`);
    } catch (err) {
      const parsed = parseCompanyConflict(err);
      setStatusError(parsed.message);
    }
  };

  return (
    <div
      className="usr-drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="company-panel-backdrop"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={item.name}
        className="usr-drawer"
        onKeyDown={onKeyDown}
        data-testid={`company-panel-${item.id}`}
      >
        <div className="usr-drawer-head">
          <div className="usr-drawer-head-main">
            <span
              className="usr-company-ico"
              style={{ ["--kind-color" as string]: `var(--kind-${item.kind})` }}
              aria-hidden="true"
            >
              <Icon name="briefcase" size={20} />
            </span>
            <div className="usr-drawer-head-copy">
              <div className="usr-drawer-title-row">
                <h2 className="usr-drawer-title">{item.name}</h2>
                {!item.isActive && <Tag tone="dark">Inactive</Tag>}
              </div>
              <div className="usr-drawer-sub">{companyKindLabel(item.kind)}</div>
            </div>
          </div>
          <button
            type="button"
            className="usr-close-btn"
            aria-label="Close panel"
            onClick={onClose}
            data-testid="button-close-company-panel"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="usr-drawer-body">
          {/* People block */}
          <Section
            title="People"
            icon="users"
            tone="teal"
            count={stats.activeUsers.length}
            data-testid="company-panel-people"
          >
            {stats.activeUsers.length === 0 && stats.inactiveUsers.length === 0 ? (
              <p className="usr-muted-p usr-amber-text">Nobody yet.</p>
            ) : (
              <div className="usr-company-people-list">
                {stats.activeUsers.map((u) => (
                  <div key={u.id} className="usr-company-person-row" data-testid={`company-person-${u.id}`}>
                    <span
                      className="usr-avatar usr-avatar--sm"
                      style={{ background: avatarColor(u.id) }}
                      aria-hidden="true"
                    >
                      {initials(u.displayName || u.username)}
                    </span>
                    <div className="usr-company-person-copy">
                      <div className="usr-company-person-name">{u.displayName}</div>
                      <span
                        className="usr-role-badge"
                        style={{ ["--role-color" as string]: roleColorVar(u.role) }}
                      >
                        <span className="usr-role-dot" aria-hidden="true" />
                        {roleLabel(u.role)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onOpenUser(u.id)}
                      data-testid={`button-open-company-person-${u.id}`}
                    >
                      Open
                    </button>
                  </div>
                ))}

                {stats.inactiveUsers.length > 0 && (
                  <div className="usr-company-inactive-group">
                    <div className="usr-company-subhd">Deactivated</div>
                    {stats.inactiveUsers.map((u) => (
                      <div
                        key={u.id}
                        className="usr-company-person-row is-inactive"
                        data-testid={`company-person-${u.id}`}
                      >
                        <span
                          className="usr-avatar usr-avatar--sm"
                          style={{ background: avatarColor(u.id) }}
                          aria-hidden="true"
                        >
                          {initials(u.displayName || u.username)}
                        </span>
                        <div className="usr-company-person-copy">
                          <div className="usr-company-person-name">{u.displayName}</div>
                          <span
                            className="usr-role-badge"
                            style={{ ["--role-color" as string]: roleColorVar(u.role) }}
                          >
                            <span className="usr-role-dot" aria-hidden="true" />
                            {roleLabel(u.role)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onOpenUser(u.id)}
                          data-testid={`button-open-company-person-${u.id}`}
                        >
                          Open
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="usr-mt-sm">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onAddPerson(item)}
                data-testid="button-add-person-to-company"
              >
                + Add a person to this company
              </button>
            </div>
          </Section>

          {/* Properties or Commercial Client link */}
          {isOrg ? (
            <Section title="Locations" icon="building" tone="navy" data-testid="company-panel-org-note">
              <p className="usr-muted-p">
                Locations, groups and work orders for {item.name} stay on the Commercial Clients page.
              </p>
              <div className="usr-mt-sm">
                <a
                  href={`/web/admin/organizations/${item.id}`}
                  className="btn btn-secondary btn-sm"
                  data-testid="link-open-client-org"
                >
                  Open Commercial Clients
                </a>
              </div>
            </Section>
          ) : (
            <Section
              title="Properties"
              icon="building"
              tone="navy"
              count={stats.properties?.length ?? 0}
              data-testid="company-panel-properties"
            >
              <p className="usr-helper">Every property any of its people can see.</p>
              {stats.properties && stats.properties.length > 0 ? (
                <div className="usr-prop-tags usr-mt-sm">
                  {stats.properties.map((p) => (
                    <Tag key={p.id}>{p.name}</Tag>
                  ))}
                </div>
              ) : (
                <p className="usr-muted-p usr-mt-sm">None.</p>
              )}
            </Section>
          )}

          {item.kind==='contractor'&&<CrewSwitch key={item.id} company={overview.companies.find(c=>c.id===item.id)!} notify={notify}/>}
          {/* Details block (contractor & management companies only) */}
          {!isOrg && (
            <Section title="Details" icon="briefcase" tone="gray" data-testid="company-panel-details">
              <div className="usr-kv-list">
                <div className="usr-kv-row">
                  <span className="usr-kv-label">Name</span>
                  <div className="usr-kv-val">
                    {!renaming ? (
                      <div className="usr-kv-inline">
                        <strong>{item.name}</strong>
                        <button
                          type="button"
                          className="usr-link-btn"
                          onClick={() => {
                            setNameDraft(item.name);
                            setRenameError(null);
                            setRenameMatches([]);
                            setRenaming(true);
                          }}
                          data-testid="button-rename-company"
                        >
                          Rename
                        </button>
                      </div>
                    ) : (
                      <div className="usr-inline-form" data-testid="form-rename-company">
                        <input
                          type="text"
                          className="usr-input"
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          aria-label="Company name"
                          data-testid="input-rename-company"
                        />
                        {renameError && (
                          <div className="usr-notice usr-notice--red" role="alert">
                            {renameMatches.length > 0
                              ? `${renameError}: ${renameMatches.map((m) => m.name).join(", ")}`
                              : renameError}
                          </div>
                        )}
                        <div className="usr-form-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={patchCompany.isPending}
                            onClick={() => void handleRename()}
                            data-testid="button-save-rename-company"
                          >
                            {patchCompany.isPending ? "Saving…" : "Save"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setRenaming(false);
                              setRenameError(null);
                              setRenameMatches([]);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="usr-kv-row">
                  <span className="usr-kv-label">Type</span>
                  <div className="usr-kv-val">{companyKindLabel(item.kind)}</div>
                </div>

                <div className="usr-kv-row">
                  <span className="usr-kv-label">Status</span>
                  <div className="usr-kv-val">
                    <span className={"usr-status" + (item.isActive ? " is-active" : " is-inactive")}>
                      {item.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>
                </div>
              </div>
            </Section>
          )}
        </div>

        <div className="usr-drawer-foot">
          <div className="usr-foot-left">
            {!isOrg && item.isActive && !confirmDeactivate && (
              <div className="usr-deactivate-wrap">
                <button
                  type="button"
                  className="btn usr-btn-danger-outline btn-sm"
                  disabled={Boolean(deactivateReason) || patchCompany.isPending}
                  onClick={() => {
                    setStatusError(null);
                    setConfirmDeactivate(true);
                  }}
                  data-testid="button-deactivate-company"
                >
                  Deactivate company
                </button>
                {deactivateReason && (
                  <span className="usr-helper" data-testid="text-deactivate-reason">
                    {deactivateReason}
                  </span>
                )}
              </div>
            )}

            {!isOrg && item.isActive && confirmDeactivate && (
              <div className="usr-confirm-box" data-testid="confirm-deactivate-company">
                <div className="usr-confirm-text">
                  Deactivate {item.name}? It won't be offered when adding people. Its history stays.
                </div>
                {statusError && (
                  <div className="usr-notice usr-notice--red" role="alert">
                    {statusError}
                  </div>
                )}
                <div className="usr-form-actions">
                  <button
                    type="button"
                    className="btn usr-btn-danger btn-sm"
                    disabled={patchCompany.isPending}
                    onClick={() => void handleStatusChange(false)}
                    data-testid="button-confirm-deactivate-company"
                  >
                    {patchCompany.isPending ? "Deactivating…" : "Deactivate"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setConfirmDeactivate(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {!isOrg && !item.isActive && (
              <div className="usr-deactivate-wrap">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={patchCompany.isPending}
                  onClick={() => void handleStatusChange(true)}
                  data-testid="button-reactivate-company"
                >
                  {patchCompany.isPending ? "Reactivating…" : "Reactivate"}
                </button>
                {statusError && (
                  <div className="usr-notice usr-notice--red" role="alert">
                    {statusError}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm usr-foot-done"
            onClick={onClose}
            data-testid="button-done-company-panel"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
