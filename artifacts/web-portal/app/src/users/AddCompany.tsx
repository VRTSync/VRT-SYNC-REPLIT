import { useRef, useState } from "react";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { Icon } from "../shell/icons";
import type { OverviewCompany } from "./model";
import { useCreateCompany } from "./useUsers";

interface Props {
  onClose: () => void;
  onCreated: (company: OverviewCompany) => void;
  onOpenCompany: (companyId: string) => void;
  notify: (msg: string) => void;
}

export default function AddCompany({ onClose, onCreated, onOpenCompany, notify }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(ref, onClose, true);

  const createCompany = useCreateCompany();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"contractor" | "management_company" | "">("");

  const canSubmit = name.trim().length > 0 && kind !== "";

  const handleSubmit = async (confirmNew = false) => {
    if (!kind) return;
    const created = await createCompany.submit(name, kind, confirmNew);
    if (created) {
      notify(`${created.name} added`);
      onCreated(created);
    }
  };

  return (
    <div
      className="usr-drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="add-company-backdrop"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Add company"
        className="usr-drawer"
        onKeyDown={onKeyDown}
        data-testid="add-company-drawer"
      >
        <div className="usr-drawer-head">
          <div className="usr-drawer-head-main">
            <span className="usr-company-ico" style={{ ["--kind-color" as string]: "var(--teal)" }} aria-hidden="true">
              <Icon name="briefcase" size={20} />
            </span>
            <div className="usr-drawer-head-copy">
              <h2 className="usr-drawer-title">Add company</h2>
              <div className="usr-drawer-sub">Group people by the company they work for.</div>
            </div>
          </div>
          <button
            type="button"
            className="usr-close-btn"
            aria-label="Close"
            onClick={onClose}
            data-testid="button-close-add-company"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="usr-drawer-body">
          <label className="usr-field">
            <span>Company name</span>
            <input
              type="text"
              className="usr-input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (createCompany.formError) createCompany.resetConflict();
              }}
              placeholder="e.g. High Plains Property Maintenance"
              data-testid="input-add-company-name"
            />
          </label>

          <div className="usr-role-group">
            <div className="usr-role-group-hd">Type</div>
            <div className="usr-role-cards">
              <button
                type="button"
                className={"usr-role-card" + (kind === "contractor" ? " is-selected" : "")}
                onClick={() => {
                  setKind("contractor");
                  if (createCompany.formError) createCompany.resetConflict();
                }}
                data-testid="card-kind-contractor"
              >
                <span className="usr-role-card-head">
                  <span
                    className="usr-role-dot"
                    style={{ background: "var(--kind-contractor)" }}
                    aria-hidden="true"
                  />
                  <strong>Contractor company</strong>
                </span>
                <span className="usr-role-card-desc">
                  Does the work: landscaping, irrigation, trees, snow. Its people are Account Managers and Crew Supervisors.
                </span>
              </button>

              <button
                type="button"
                className={"usr-role-card" + (kind === "management_company" ? " is-selected" : "")}
                onClick={() => {
                  setKind("management_company");
                  if (createCompany.formError) createCompany.resetConflict();
                }}
                data-testid="card-kind-management"
              >
                <span className="usr-role-card-head">
                  <span
                    className="usr-role-dot"
                    style={{ background: "var(--kind-management_company)" }}
                    aria-hidden="true"
                  />
                  <strong>Management company</strong>
                </span>
                <span className="usr-role-card-desc">
                  Manages HOAs on the board's behalf. Its people are Property Managers.
                </span>
              </button>
            </div>
          </div>

          <p className="usr-helper">
            Commercial clients (like a bank with many branches) are added on the{" "}
            <a href="/web/admin/organizations" className="usr-inline-link">
              Commercial Clients page
            </a>
            , because they come with locations and groups.
          </p>

          {createCompany.formError && (
            <div className="usr-notice usr-notice--amber" role="alert" data-testid="add-company-conflict">
              <div>{createCompany.formError}</div>
              {createCompany.matches.length > 0 && (
                <div className="usr-similar-list">
                  <div className="usr-similar-label">Did you mean…?</div>
                  {createCompany.matches.map((m) => (
                    <div key={m.id} className="usr-similar-row">
                      <span>{m.name}</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onOpenCompany(m.id)}
                        data-testid={`button-open-similar-company-${m.id}`}
                      >
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {createCompany.canCreateAnyway && (
                <div className="usr-form-actions usr-mt-xs">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={createCompany.isPending}
                    onClick={() => void handleSubmit(true)}
                    data-testid="button-create-company-anyway-drawer"
                  >
                    Create anyway
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="usr-drawer-foot">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!canSubmit || createCompany.isPending}
            onClick={() => void handleSubmit(false)}
            data-testid="button-submit-add-company"
          >
            {createCompany.isPending ? "Adding…" : "Add company"}
          </button>
        </div>
      </div>
    </div>
  );
}
