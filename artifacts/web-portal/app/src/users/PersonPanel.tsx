import { useEffect, useMemo, useRef, useState } from "react";
import { roleLabel } from "@workspace/roles";
import { errorMessage } from "../api";
import { initials } from "../session";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { Section } from "../ui/Section";
import { Icon } from "../shell/icons";
import PropertyChecklist from "./PropertyChecklist";
import {
  allowedRoleTargets,
  avatarColor,
  checkPasswordClient,
  firstName,
  generatePassword,
  isSharedLogin,
  type OverviewUser,
  type UsersOverview,
} from "./model";
import { COMMERCIAL_ROLES, PROPERTY_ASSIGNABLE_ROLES, ROLE_META, roleColorVar, type UserRoleKey } from "./roles";
import {
  usePatchUser,
  useReplaceUserCommunities,
  useUpdateUserRole,
  useUpdateUserStatus,
} from "./useUsers";

interface Props {
  user: OverviewUser;
  meId: string;
  overview: UsersOverview;
  initialOpenChecklist?: boolean;
  onClose: () => void;
  notify: (msg: string) => void;
}

export default function PersonPanel({
  user,
  meId,
  overview,
  initialOpenChecklist = false,
  onClose,
  notify,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(ref, onClose, true);
  const isSelf = user.id === meId;
  const meta = ROLE_META[user.role];
  const isAssignable = PROPERTY_ASSIGNABLE_ROLES.has(user.role);

  const patchUser = usePatchUser();
  const replaceComms = useReplaceUserCommunities();
  const updateRole = useUpdateUserRole();
  const updateStatus = useUpdateUserStatus();

  // Role edit state
  const [editingRole, setEditingRole] = useState(false);
  const roleTargets = useMemo(() => allowedRoleTargets(user, meId), [user, meId]);
  const [nextRole, setNextRole] = useState<UserRoleKey>(roleTargets[0] ?? "contractor");
  const [roleHoaCommunityId, setRoleHoaCommunityId] = useState(user.hoaCommunityId ?? "");
  const [roleCompanyId, setRoleCompanyId] = useState(user.companyId ?? "");
  const [roleError, setRoleError] = useState<string | null>(null);

  // Company edit state
  const [editingCompany, setEditingCompany] = useState(false);
  const [nextCompanyId, setNextCompanyId] = useState(user.companyId ?? "");
  const [companyError, setCompanyError] = useState<string | null>(null);

  // Properties checklist state
  const [editingProps, setEditingProps] = useState(initialOpenChecklist && isAssignable);
  const [selectedPropIds, setSelectedPropIds] = useState<string[]>(() => user.properties.map((p) => p.id));
  const [propsError, setPropsError] = useState<string | null>(null);

  // Email edit state
  const [editingEmail, setEditingEmail] = useState(false);
  const [nextEmail, setNextEmail] = useState(user.username);
  const [emailError, setEmailError] = useState<string | null>(null);

  // Password reset state
  const [editingPw, setEditingPw] = useState(false);
  const [newPw, setNewPw] = useState("");
  const [pwRequireChange, setPwRequireChange] = useState(true);
  const [pwError, setPwError] = useState<string | null>(null);
  const [savedPwOnce, setSavedPwOnce] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  // Deactivate confirmation state
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPropIds(user.properties.map((p) => p.id));
  }, [user.id, user.properties]);

  useEffect(() => {
    setEditingProps(initialOpenChecklist && PROPERTY_ASSIGNABLE_ROLES.has(user.role));
    setEditingRole(false);
    setEditingCompany(false);
    setEditingEmail(false);
    setEditingPw(false);
    setSavedPwOnce(null);
    setCopyNote(null);
    setConfirmDeactivate(false);
    setRoleError(null);
    setCompanyError(null);
    setPropsError(null);
    setEmailError(null);
    setPwError(null);
    setStatusError(null);
  }, [user.id, initialOpenChecklist]);

  const activeContractorCompanies = useMemo(
    () => overview.companies.filter((c) => c.isActive && c.kind === "contractor"),
    [overview.companies],
  );
  const activeMgmtCompanies = useMemo(
    () => overview.companies.filter((c) => c.isActive && c.kind === "management_company"),
    [overview.companies],
  );

  const openRoleEdit = () => {
    const first = roleTargets[0];
    if (!first) return;
    setNextRole(first);
    setRoleHoaCommunityId(user.hoaCommunityId ?? overview.communities[0]?.id ?? "");
    setRoleCompanyId(user.companyId ?? "");
    setRoleError(null);
    setEditingRole(true);
    setEditingCompany(false);
  };

  const handleSaveRole = async () => {
    setRoleError(null);
    const needsHoa = nextRole === "hoa_admin" || nextRole === "hoa_member";
    const needsContractor = nextRole === "contractor_manager" || nextRole === "contractor";
    const needsMgmt = nextRole === "property_manager";
    if (needsHoa && !roleHoaCommunityId) {
      setRoleError("Choose a property for this HOA role.");
      return;
    }
    if (nextRole === "contractor_manager" && !roleCompanyId) {
      setRoleError("Account Managers must have a contractor company.");
      return;
    }
    try {
      await updateRole.mutateAsync({
        id: user.id,
        role: nextRole,
        hoaCommunityId: needsHoa ? roleHoaCommunityId : null,
        companyId: needsContractor || needsMgmt ? (roleCompanyId || null) : null,
      });
      setEditingRole(false);
      notify(`Updated ${user.displayName}'s role to ${roleLabel(nextRole)}.`);
    } catch (err) {
      setRoleError(errorMessage(err, "Could not change role."));
    }
  };

  const openCompanyEdit = () => {
    setNextCompanyId(user.companyId ?? "");
    setCompanyError(null);
    setEditingCompany(true);
    setEditingRole(false);
  };

  const handleSaveCompany = async () => {
    setCompanyError(null);
    if (user.role === "contractor_manager" && !nextCompanyId) {
      setCompanyError("Account Managers must have a contractor company.");
      return;
    }
    try {
      await patchUser.mutateAsync({ id: user.id, companyId: nextCompanyId || null });
      setEditingCompany(false);
      notify("Company updated.");
    } catch (err) {
      setCompanyError(errorMessage(err, "Could not update company."));
    }
  };

  const handleRemoveProperty = async (propId: string, propName: string) => {
    setPropsError(null);
    const remaining = user.properties.filter((p) => p.id !== propId).map((p) => p.id);
    try {
      await replaceComms.mutateAsync({ id: user.id, communityIds: remaining });
      notify(`Removed ${propName}`);
    } catch (err) {
      setPropsError(errorMessage(err, "Could not remove property."));
    }
  };

  const handleSaveProperties = async () => {
    setPropsError(null);
    try {
      await replaceComms.mutateAsync({ id: user.id, communityIds: selectedPropIds });
      setEditingProps(false);
      const count = selectedPropIds.length;
      notify(`${user.displayName} now has ${count} ${count === 1 ? "property" : "properties"}`);
    } catch (err) {
      setPropsError(errorMessage(err, "Could not save properties."));
    }
  };

  const handleSaveEmail = async () => {
    setEmailError(null);
    try {
      await patchUser.mutateAsync({ id: user.id, username: nextEmail });
      setEditingEmail(false);
      notify("Email updated.");
    } catch (err) {
      setEmailError(errorMessage(err, "Could not update email."));
    }
  };

  const pwChecks = checkPasswordClient(newPw, user.username);

  const handleSavePassword = async () => {
    setPwError(null);
    try {
      await patchUser.mutateAsync({
        id: user.id,
        newPassword: newPw,
        mustChangePassword: pwRequireChange,
      });
      setSavedPwOnce(newPw);
      setNewPw("");
      setEditingPw(false);
      notify("Password saved");
    } catch (err) {
      setPwError(errorMessage(err, "Could not save password."));
    }
  };

  const handleCopySavedPw = async () => {
    if (!savedPwOnce) return;
    try {
      await navigator.clipboard.writeText(savedPwOnce);
      setCopyNote("Copied.");
    } catch {
      setCopyNote("Copy didn't work. Select the text instead.");
    }
  };

  const handleDeactivate = async () => {
    setStatusError(null);
    try {
      await updateStatus.mutateAsync({ id: user.id, isActive: false });
      setConfirmDeactivate(false);
      notify(`${user.displayName} can no longer sign in.`);
    } catch (err) {
      setStatusError(errorMessage(err, "Could not deactivate user."));
    }
  };

  const handleReactivate = async () => {
    setStatusError(null);
    try {
      await updateStatus.mutateAsync({ id: user.id, isActive: true });
      notify(`${user.displayName} can sign in again.`);
    } catch (err) {
      setStatusError(errorMessage(err, "Could not reactivate user."));
    }
  };

  const companiesForCurrentRole =
    user.role === "property_manager" ? activeMgmtCompanies : activeContractorCompanies;

  const movingAwayFromAssignable =
    PROPERTY_ASSIGNABLE_ROLES.has(user.role) &&
    !PROPERTY_ASSIGNABLE_ROLES.has(nextRole) &&
    user.propertyCount > 0;

  return (
    <div
      className="sc-overlay usr-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="drawer-backdrop-person"
    >
      <aside
        className="usr-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="usr-person-title"
        ref={ref}
        onKeyDown={onKeyDown}
        tabIndex={-1}
        data-testid="drawer-person"
      >
        <header className="usr-drawer-band">
          <div className="usr-drawer-band-main">
            <span
              className="usr-avatar usr-avatar--lg"
              style={{ background: avatarColor(user.id) }}
              aria-hidden="true"
            >
              {initials(user.displayName || user.username)}
            </span>
            <div className="usr-drawer-band-copy">
              <div className="usr-drawer-name-row">
                <h2 id="usr-person-title" className="usr-drawer-title">{user.displayName}</h2>
                {!user.isActive && <span className="usr-tag usr-tag--muted">Deactivated</span>}
              </div>
              <div className="usr-drawer-sub">{user.username}</div>
              <div className="usr-drawer-badges">
                <span className="usr-role-badge" style={{ ["--role-color" as string]: roleColorVar(user.role) }}>
                  <span className="usr-role-dot" aria-hidden="true" />
                  {roleLabel(user.role)}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="usr-close-btn"
            aria-label="Close"
            onClick={onClose}
            data-testid="button-close-person"
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="usr-drawer-body">
          {/* Role block */}
          <Section title="Role" icon="user" tone="teal" data-testid="section-person-role">
            <div className="usr-kv-list">
              <div className="usr-kv">
                <span className="usr-kv-k">Role</span>
                <span className="usr-kv-v">
                  <span>{roleLabel(user.role)}</span>
                  {isSelf ? (
                    <span className="usr-kv-note">You can't change your own role.</span>
                  ) : !editingRole ? (
                    <button
                      type="button"
                      className="usr-link-btn"
                      onClick={openRoleEdit}
                      data-testid="button-change-role"
                    >
                      Change
                    </button>
                  ) : null}
                </span>
              </div>

              {editingRole && !isSelf && (
                <div className="usr-inline-form" data-testid="form-change-role">
                  <label className="usr-field">
                    <span>New role</span>
                    <select
                      className="usr-select"
                      value={nextRole}
                      onChange={(e) => {
                        const r = e.target.value as UserRoleKey;
                        setNextRole(r);
                        setRoleCompanyId("");
                        setRoleError(null);
                      }}
                      data-testid="select-new-role"
                    >
                      {roleTargets.map((r) => (
                        <option key={r} value={r}>{roleLabel(r)}</option>
                      ))}
                    </select>
                  </label>

                  {(nextRole === "hoa_admin" || nextRole === "hoa_member") && (
                    <label className="usr-field">
                      <span>Property</span>
                      <select
                        className="usr-select"
                        value={roleHoaCommunityId}
                        onChange={(e) => setRoleHoaCommunityId(e.target.value)}
                        data-testid="select-role-hoa-property"
                      >
                        <option value="">Choose a property…</option>
                        {overview.communities.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  {(nextRole === "contractor_manager" || nextRole === "contractor") && (
                    <label className="usr-field">
                      <span>
                        Contractor company{nextRole === "contractor_manager" ? " (required)" : " (optional)"}
                      </span>
                      <select
                        className="usr-select"
                        value={roleCompanyId}
                        onChange={(e) => setRoleCompanyId(e.target.value)}
                        data-testid="select-role-company"
                      >
                        <option value="">
                          {nextRole === "contractor_manager" ? "Choose a contractor company…" : "No company"}
                        </option>
                        {activeContractorCompanies.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  {nextRole === "property_manager" && (
                    <label className="usr-field">
                      <span>Management company (optional)</span>
                      <select
                        className="usr-select"
                        value={roleCompanyId}
                        onChange={(e) => setRoleCompanyId(e.target.value)}
                        data-testid="select-role-company"
                      >
                        <option value="">No company</option>
                        {activeMgmtCompanies.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  {movingAwayFromAssignable && (
                    <p className="usr-helper">Their property list is kept but not used by the new role.</p>
                  )}
                  <p className="usr-helper">Changing the role signs {firstName(user.displayName)} out everywhere.</p>
                  {roleError && <div className="usr-notice usr-notice--red" role="alert">{roleError}</div>}
                  <div className="usr-form-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={updateRole.isPending}
                      onClick={() => void handleSaveRole()}
                      data-testid="button-save-role"
                    >
                      {updateRole.isPending ? "Saving…" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingRole(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {isAssignable && (
                <div className="usr-kv">
                  <span className="usr-kv-k">Company</span>
                  <span className="usr-kv-v">
                    <span>{user.companyName ?? "None"}</span>
                    {!editingCompany && (
                      <button
                        type="button"
                        className="usr-link-btn"
                        onClick={openCompanyEdit}
                        data-testid="button-change-company"
                      >
                        Change
                      </button>
                    )}
                  </span>
                </div>
              )}

              {editingCompany && isAssignable && (
                <div className="usr-inline-form" data-testid="form-change-company">
                  <label className="usr-field">
                    <span>{user.role === "property_manager" ? "Management company" : "Contractor company"}</span>
                    <select
                      className="usr-select"
                      value={nextCompanyId}
                      onChange={(e) => setNextCompanyId(e.target.value)}
                      data-testid="select-edit-company"
                    >
                      {user.role !== "contractor_manager" && <option value="">No company</option>}
                      {user.role === "contractor_manager" && !nextCompanyId && (
                        <option value="">Choose a contractor company…</option>
                      )}
                      {companiesForCurrentRole.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </label>
                  {companyError && <div className="usr-notice usr-notice--red" role="alert">{companyError}</div>}
                  <div className="usr-form-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={patchUser.isPending}
                      onClick={() => void handleSaveCompany()}
                      data-testid="button-save-company"
                    >
                      {patchUser.isPending ? "Saving…" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingCompany(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {COMMERCIAL_ROLES.has(user.role) && (
                <div className="usr-kv">
                  <span className="usr-kv-k">Commercial client</span>
                  <span className="usr-kv-v">{user.organizationName ?? "None"}</span>
                </div>
              )}
            </div>
            <p className="usr-sees-line">
              <strong>Sees:</strong> {meta.sees}
            </p>
          </Section>

          {/* Properties block */}
          <Section
            title="Properties"
            icon="building"
            tone="navy"
            count={isAssignable ? user.propertyCount : undefined}
            data-testid="section-person-properties"
          >
            {(user.role === "admin" || user.role === "map_creator") && (
              <p className="usr-muted-p">
                {roleLabel(user.role)}s see every property automatically. Nothing to assign.
              </p>
            )}

            {(user.role === "hoa_admin" || user.role === "hoa_member") && (
              <div className="usr-stack-sm">
                <p className="usr-kv-line">
                  <strong>Property:</strong> {user.hoaCommunityName ?? "None yet"}
                </p>
                <p className="usr-muted-p">
                  {user.role === "hoa_admin"
                    ? "One HOA Admin per property."
                    : "Up to 4 Board Members per property."}{" "}
                  To change the property, use Change role above.
                </p>
              </div>
            )}

            {COMMERCIAL_ROLES.has(user.role) && (
              <p className="usr-muted-p">
                Commercial Managers and Viewers see all of their commercial client's locations. Locations are managed on the{" "}
                <a href="/web/admin/organizations" className="usr-inline-link">
                  Commercial Clients
                </a>{" "}
                page.
              </p>
            )}

            {isAssignable && (
              <div className="usr-stack-sm">
                {user.propertyCount === 0 && !editingProps && (
                  <div className="usr-notice usr-notice--amber">
                    No properties yet. {user.displayName} can sign in but will see an empty dashboard.
                  </div>
                )}

                {propsError && <div className="usr-notice usr-notice--red" role="alert">{propsError}</div>}

                {!editingProps && user.properties.length > 0 && (
                  <ul className="usr-prop-list" data-testid="list-person-properties">
                    {user.properties.map((p) => (
                      <li key={p.id} className="usr-prop-item">
                        <span>{p.name}</span>
                        <button
                          type="button"
                          className="usr-prop-remove"
                          aria-label={`Remove ${p.name}`}
                          disabled={replaceComms.isPending}
                          onClick={() => void handleRemoveProperty(p.id, p.name)}
                          data-testid={`button-remove-prop-${p.id}`}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {editingProps ? (
                  <div className="usr-inline-form">
                    <PropertyChecklist
                      communities={overview.communities}
                      selectedIds={selectedPropIds}
                      onChange={setSelectedPropIds}
                    />
                    <div className="usr-form-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={replaceComms.isPending}
                        onClick={() => void handleSaveProperties()}
                        data-testid="button-save-properties"
                      >
                        {replaceComms.isPending ? "Saving…" : "Save properties"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setSelectedPropIds(user.properties.map((p) => p.id));
                          setEditingProps(false);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSelectedPropIds(user.properties.map((p) => p.id));
                        setEditingProps(true);
                      }}
                      data-testid="button-add-properties"
                    >
                      + Add properties
                    </button>
                  </div>
                )}
              </div>
            )}
          </Section>

          {/* Sign-in block */}
          <Section title="Sign-in" icon="settings" tone="gray" data-testid="section-person-signin">
            <div className="usr-kv-list">
              <div className="usr-kv">
                <span className="usr-kv-k">Email / username</span>
                <span className="usr-kv-v">
                  <span>{user.username}</span>
                  {!editingEmail && (
                    <button
                      type="button"
                      className="usr-link-btn"
                      onClick={() => {
                        setNextEmail(user.username);
                        setEmailError(null);
                        setEditingEmail(true);
                      }}
                      data-testid="button-edit-email"
                    >
                      Edit
                    </button>
                  )}
                </span>
              </div>
              {!user.hasEmail && !editingEmail && (
                <p className="usr-helper">Add an email so they can sign in with it.</p>
              )}

              {editingEmail && (
                <div className="usr-inline-form" data-testid="form-edit-email">
                  <input
                    type="email"
                    className="usr-input"
                    value={nextEmail}
                    onChange={(e) => setNextEmail(e.target.value)}
                    placeholder="name@company.com"
                    data-testid="input-edit-email"
                  />
                  {emailError && <div className="usr-notice usr-notice--red" role="alert">{emailError}</div>}
                  <div className="usr-form-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={patchUser.isPending}
                      onClick={() => void handleSaveEmail()}
                      data-testid="button-save-email"
                    >
                      {patchUser.isPending ? "Saving…" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingEmail(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="usr-kv">
                <span className="usr-kv-k">Password</span>
                <span className="usr-kv-v">
                  <span>
                    {user.mustChangePassword
                      ? "Temporary: they will choose their own when they next sign in"
                      : "Set by them"}
                  </span>
                  {!editingPw && (
                    <button
                      type="button"
                      className="usr-link-btn"
                      onClick={() => {
                        setNewPw("");
                        setPwRequireChange(true);
                        setPwError(null);
                        setSavedPwOnce(null);
                        setCopyNote(null);
                        setEditingPw(true);
                      }}
                      data-testid="button-set-password"
                    >
                      Set a new one
                    </button>
                  )}
                </span>
              </div>

              {savedPwOnce && !editingPw && (
                <div className="usr-notice usr-notice--green" data-testid="saved-password-once">
                  <div>
                    <strong>New password (shown once):</strong>{" "}
                    <code className="usr-mono">{savedPwOnce}</code>
                  </div>
                  <div className="usr-form-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleCopySavedPw()}
                      data-testid="button-copy-reset-password"
                    >
                      Copy
                    </button>
                    {copyNote && <span className="usr-helper">{copyNote}</span>}
                  </div>
                </div>
              )}

              {editingPw && (
                <div className="usr-inline-form" data-testid="form-set-password">
                  <div className="usr-pw-row">
                    <input
                      type="text"
                      className="usr-input usr-mono"
                      value={newPw}
                      onChange={(e) => setNewPw(e.target.value)}
                      placeholder="At least 12 characters"
                      autoComplete="new-password"
                      data-testid="input-new-password"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setNewPw(generatePassword())}
                      data-testid="button-generate-reset-password"
                    >
                      Generate
                    </button>
                  </div>
                  <ul className="usr-pw-checks">
                    <li className={pwChecks.lengthOk ? "is-ok" : ""}>At least 12 characters</li>
                    <li className={pwChecks.notEmailOk ? "is-ok" : ""}>Not the same as the email or username</li>
                    <li>Not a common password</li>
                  </ul>
                  <label className="usr-checkbox-row">
                    <input
                      type="checkbox"
                      checked={pwRequireChange}
                      onChange={(e) => setPwRequireChange(e.target.checked)}
                    />
                    <span>Ask them to choose their own password when they next sign in</span>
                  </label>
                  <p className="usr-helper">
                    Saving signs them out everywhere. Tell them the new password yourself; VRTSync doesn't send email yet.
                  </p>
                  {pwError && <div className="usr-notice usr-notice--red" role="alert">{pwError}</div>}
                  <div className="usr-form-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={patchUser.isPending || !newPw}
                      onClick={() => void handleSavePassword()}
                      data-testid="button-save-password"
                    >
                      {patchUser.isPending ? "Saving…" : "Save password"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingPw(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="usr-kv">
                <span className="usr-kv-k">Status</span>
                <span className="usr-kv-v">{user.isActive ? "Active" : "Deactivated"}</span>
              </div>
            </div>
          </Section>

          {isSharedLogin(user) && (
            <div className="usr-notice usr-notice--amber" data-testid="notice-shared-login">
              Shared login. Everyone who uses "{user.username}" shows up as the same person on work orders and on the
              phone. Give each person their own login (same company, their own properties), then deactivate this one.
            </div>
          )}

          {statusError && <div className="usr-notice usr-notice--red" role="alert">{statusError}</div>}
        </div>

        <footer className="usr-drawer-foot">
          {!isSelf && user.isActive && !confirmDeactivate && (
            <button
              type="button"
              className="usr-btn-danger-outline"
              onClick={() => setConfirmDeactivate(true)}
              data-testid="button-deactivate-start"
            >
              Deactivate
            </button>
          )}
          {!isSelf && user.isActive && confirmDeactivate && (
            <div className="usr-confirm-inline" role="group" aria-label="Confirm deactivation" data-testid="confirm-deactivate">
              <p>Deactivate {user.displayName}? They can't sign in and are signed out now. Their history stays.</p>
              <div className="usr-form-actions">
                <button
                  type="button"
                  className="usr-btn-danger"
                  disabled={updateStatus.isPending}
                  onClick={() => void handleDeactivate()}
                  data-testid="button-deactivate-confirm"
                >
                  {updateStatus.isPending ? "Deactivating…" : "Deactivate"}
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
          {!isSelf && !user.isActive && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={updateStatus.isPending}
              onClick={() => void handleReactivate()}
              data-testid="button-reactivate"
            >
              {updateStatus.isPending ? "Reactivating…" : "Reactivate"}
            </button>
          )}
          {!confirmDeactivate && (
            <button
              type="button"
              className="btn btn-primary usr-foot-done"
              onClick={onClose}
              data-testid="button-person-done"
            >
              Done
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}
