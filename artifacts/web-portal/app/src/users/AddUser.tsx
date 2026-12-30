import { useMemo, useRef, useState } from "react";
import { roleLabel } from "@workspace/roles";
import { errorMessage } from "../api";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { Icon } from "../shell/icons";
import PropertyChecklist from "./PropertyChecklist";
import {
  checkPasswordClient,
  companyPropertiesUnion,
  EMAIL_RE,
  generatePassword,
  hoaSlotUsage,
  type UsersOverview,
} from "./model";
import {
  COMMERCIAL_ROLES,
  PROPERTY_ASSIGNABLE_ROLES,
  ROLE_META,
  ROLE_ORDER,
  ROLE_SIDE_ORDER,
  roleColorVar,
  type UserRoleKey,
} from "./roles";
import { useCreateCompany, useCreateUser } from "./useUsers";

interface Props {
  overview: UsersOverview;
  initialCommunityId?: string;
  initialRole?: UserRoleKey | "";
  initialCompanyId?: string;
  initialOrganizationId?: string;
  onClose: () => void;
  notify: (msg: string) => void;
}

type StepKey = "role" | "works_for" | "properties" | "signin" | "check";

const ALL_STEPS: { key: StepKey; label: string }[] = [
  { key: "role", label: "Role" },
  { key: "works_for", label: "Works for" },
  { key: "properties", label: "Properties" },
  { key: "signin", label: "Sign-in" },
  { key: "check", label: "Check" },
];

export default function AddUser({
  overview,
  initialCommunityId = "",
  initialRole = "",
  initialCompanyId = "",
  initialOrganizationId = "",
  onClose,
  notify,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(ref, onClose, true);

  const createUser = useCreateUser();
  const createCompany = useCreateCompany();

  const [step, setStep] = useState<StepKey>("role");
  const [role, setRole] = useState<UserRoleKey | "">(initialRole);
  const [hoaCommunityId, setHoaCommunityId] = useState(initialRole === "hoa_admin" || initialRole === "hoa_member" ? initialCommunityId : "");
  const [organizationId, setOrganizationId] = useState(initialOrganizationId);
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const [communityIds, setCommunityIds] = useState<string[]>(initialCommunityId && (initialRole === "property_manager" || initialRole === "contractor_manager") ? [initialCommunityId] : []);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  const [mustChangePassword, setMustChangePassword] = useState(true);

  // Inline new company mini form
  const [addingCompany, setAddingCompany] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState("");

  // Server error on Check step
  const [submitError, setSubmitError] = useState<{ message: string; fixStep?: StepKey; fixLabel?: string } | null>(null);

  // Done state
  const [doneInfo, setDoneInfo] = useState<{
    name: string;
    email: string;
    password: string;
    mustChangePassword: boolean;
  } | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const applicableSteps = useMemo(() => {
    const s = new Set<StepKey>(["role", "signin", "check"]);
    if (role && role !== "admin" && role !== "map_creator") s.add("works_for");
    if (role && PROPERTY_ASSIGNABLE_ROLES.has(role)) s.add("properties");
    return s;
  }, [role]);

  const orderedApplicable = useMemo(
    () => ALL_STEPS.map((x) => x.key).filter((k) => applicableSteps.has(k)),
    [applicableSteps],
  );

  const goNext = () => {
    const idx = orderedApplicable.indexOf(step);
    if (idx >= 0 && idx < orderedApplicable.length - 1) {
      setSubmitError(null);
      setStep(orderedApplicable[idx + 1]);
    }
  };

  const goBack = () => {
    const idx = orderedApplicable.indexOf(step);
    if (idx > 0) {
      setSubmitError(null);
      setStep(orderedApplicable[idx - 1]);
    }
  };

  const activeContractorCompanies = useMemo(
    () => overview.companies.filter((c) => c.isActive && c.kind === "contractor"),
    [overview.companies],
  );
  const activeMgmtCompanies = useMemo(
    () => overview.companies.filter((c) => c.isActive && c.kind === "management_company"),
    [overview.companies],
  );

  const boardLimit = overview.communities.find((c) => c.id === hoaCommunityId)?.boardMemberLimit ?? 4;
  const hoaUsage = useMemo(
    () => (hoaCommunityId ? hoaSlotUsage(overview.users, hoaCommunityId) : { admin: null, memberCount: 0 }),
    [overview.users, hoaCommunityId],
  );

  const selectedHoaCommunity = useMemo(
    () => overview.communities.find((c) => c.id === hoaCommunityId) ?? null,
    [overview.communities, hoaCommunityId],
  );

  const selectedCompany = useMemo(
    () => overview.companies.find((c) => c.id === companyId) ?? null,
    [overview.companies, companyId],
  );

  const selectedOrg = useMemo(
    () => overview.organizations.find((o) => o.id === organizationId) ?? null,
    [overview.organizations, organizationId],
  );

  const coworkerProps = useMemo(
    () => (companyId ? companyPropertiesUnion(overview.users, companyId) : []),
    [overview.users, companyId],
  );

  const pwChecks = checkPasswordClient(password, email);

  // Can advance from current step?
  const canProceed = useMemo(() => {
    if (step === "role") return Boolean(role);
    if (step === "works_for") {
      if (role === "hoa_admin") return Boolean(hoaCommunityId) && !hoaUsage.admin;
      if (role === "hoa_member") return Boolean(hoaCommunityId) && hoaUsage.memberCount < boardLimit;
      if (role && COMMERCIAL_ROLES.has(role)) return Boolean(organizationId);
      if (role === "contractor_manager") return Boolean(companyId);
      return true;
    }
    if (step === "properties") return true;
    if (step === "signin") {
      return (
        displayName.trim().length > 0 &&
        EMAIL_RE.test(email.trim()) &&
        pwChecks.lengthOk &&
        pwChecks.notEmailOk
      );
    }
    return true;
  }, [step, role, hoaCommunityId, hoaUsage, organizationId, companyId, displayName, email, pwChecks]);

  const companyKindForRole: "contractor" | "management_company" =
    role === "property_manager" ? "management_company" : "contractor";

  const handleCreateCompany = async (confirmNew = false) => {
    const created = await createCompany.submit(newCompanyName, companyKindForRole, confirmNew);
    if (created) {
      setCompanyId(created.id);
      setAddingCompany(false);
      setNewCompanyName("");
      notify(`Added ${created.name}.`);
    }
  };

  const handleSubmit = async () => {
    if (!role) return;
    setSubmitError(null);
    const trimmedEmail = email.trim().toLowerCase();
    try {
      await createUser.mutateAsync({
        username: trimmedEmail,
        password,
        displayName: displayName.trim(),
        role,
        ...(role === "hoa_admin" || role === "hoa_member" ? { hoaCommunityId } : {}),
        ...(COMMERCIAL_ROLES.has(role) ? { organizationId } : {}),
        ...(PROPERTY_ASSIGNABLE_ROLES.has(role) ? { companyId: companyId || null, communityIds } : {}),
        mustChangePassword,
      });
      setDoneInfo({
        name: displayName.trim(),
        email: trimmedEmail,
        password,
        mustChangePassword,
      });
      notify(`${displayName.trim()} can now sign in.`);
    } catch (err) {
      const msg = errorMessage(err, "Could not create user.");
      const lower = msg.toLowerCase();
      if (lower.includes("email") || lower.includes("username") || lower.includes("password")) {
        setSubmitError({ message: msg, fixStep: "signin", fixLabel: "Back to Sign-in" });
      } else if (lower.includes("hoa") || lower.includes("company") || lower.includes("organization") || lower.includes("commercial")) {
        setSubmitError({ message: msg, fixStep: "works_for", fixLabel: "Back to Works for" });
      } else {
        setSubmitError({ message: msg });
      }
    }
  };

  const resetAll = () => {
    setStep("role");
    setRole("");
    setHoaCommunityId("");
    setOrganizationId("");
    setCompanyId("");
    setCommunityIds([]);
    setDisplayName("");
    setEmail("");
    setPassword(generatePassword());
    setMustChangePassword(true);
    setAddingCompany(false);
    setNewCompanyName("");
    createCompany.resetConflict();
    setSubmitError(null);
    setDoneInfo(null);
    setCopyStatus(null);
  };

  const signInUrl = typeof window !== "undefined" ? `${window.location.origin}/web/login` : "/web/login";

  const handleCopySignIn = async () => {
    if (!doneInfo) return;
    const text = [
      `Sign in to VRTSync: ${signInUrl}`,
      `Email: ${doneInfo.email}`,
      `Temporary password: ${doneInfo.password}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied sign-in details.");
    } catch {
      setCopyStatus("Copy didn't work. Select the text instead.");
    }
  };

  const selectedCommunities = useMemo(() => {
    const idSet = new Set(communityIds);
    return overview.communities.filter((c) => idSet.has(c.id));
  }, [overview.communities, communityIds]);

  return (
    <div
      className="sc-overlay usr-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="drawer-backdrop-add-user"
    >
      <aside
        className="usr-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="usr-add-title"
        ref={ref}
        onKeyDown={onKeyDown}
        tabIndex={-1}
        data-testid="drawer-add-user"
      >
        <header className="usr-drawer-band">
          <div className="usr-drawer-band-main">
            <div className="vrt-band-icon" aria-hidden="true">
              <Icon name="user" size={20} />
            </div>
            <div className="usr-drawer-band-copy">
              <h2 id="usr-add-title" className="usr-drawer-title">Add user</h2>
              <div className="usr-drawer-sub">
                {doneInfo ? "Account ready" : "Set up a personal sign-in"}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="usr-close-btn"
            aria-label="Close"
            onClick={onClose}
            data-testid="button-close-add-user"
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        {!doneInfo && (
          <nav className="usr-steps" aria-label="Add user steps">
            {ALL_STEPS.map((s, idx) => {
              const skipped = Boolean(role) && !applicableSteps.has(s.key);
              const active = step === s.key;
              const curIdx = orderedApplicable.indexOf(step);
              const sIdx = orderedApplicable.indexOf(s.key);
              const completed = !skipped && sIdx >= 0 && sIdx < curIdx;
              return (
                <span key={s.key} className="usr-step-wrap">
                  {idx > 0 && <span className="usr-step-sep" aria-hidden="true">·</span>}
                  <span
                    className={[
                      "usr-step",
                      active ? "is-active" : "",
                      completed ? "is-done" : "",
                      skipped ? "is-skipped" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    {s.label}
                  </span>
                </span>
              );
            })}
          </nav>
        )}

        <div className="usr-drawer-body">
          {doneInfo ? (
            <div className="usr-stack" data-testid="add-user-done">
              <div className="usr-notice usr-notice--green">
                <strong>{doneInfo.name} can now sign in.</strong>
              </div>
              <div className="usr-done-card">
                <div className="usr-kv">
                  <span className="usr-kv-k">Sign-in page</span>
                  <span className="usr-kv-v usr-mono">{signInUrl}</span>
                </div>
                <div className="usr-kv">
                  <span className="usr-kv-k">Email</span>
                  <span className="usr-kv-v usr-mono">{doneInfo.email}</span>
                </div>
                <div className="usr-kv">
                  <span className="usr-kv-k">Temporary password</span>
                  <span className="usr-kv-v usr-mono" data-testid="text-done-password">{doneInfo.password}</span>
                </div>
              </div>
              <div className="usr-form-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleCopySignIn()}
                  data-testid="button-copy-signin"
                >
                  Copy sign-in details
                </button>
                {copyStatus && <span className="usr-helper">{copyStatus}</span>}
              </div>
              <p className="usr-helper">
                The password won't be shown again.
                {doneInfo.mustChangePassword
                  ? " They will be asked to choose their own password when they first sign in."
                  : ""}
              </p>
            </div>
          ) : step === "role" ? (
            <div className="usr-stack" data-testid="step-role">
              <p className="usr-step-intro">What does this person do? You can change it later.</p>
              {ROLE_SIDE_ORDER.map((side) => {
                const rolesInSide = ROLE_ORDER.filter((r) => ROLE_META[r].side === side);
                return (
                  <div key={side} className="usr-role-group">
                    <div className="usr-role-group-hd">{side}</div>
                    <div className="usr-role-cards">
                      {rolesInSide.map((r) => {
                        const m = ROLE_META[r];
                        const selected = role === r;
                        return (
                          <button
                            key={r}
                            type="button"
                            className={"usr-role-card" + (selected ? " is-selected" : "")}
                            onClick={() => {
                              // A community link can arrive before staff have chosen a role.
                              if (initialCommunityId && !role) {
                                if (r === "hoa_admin" || r === "hoa_member") setHoaCommunityId(initialCommunityId);
                                if (PROPERTY_ASSIGNABLE_ROLES.has(r)) setCommunityIds([initialCommunityId]);
                              }
                              setRole(r);
                              if (!PROPERTY_ASSIGNABLE_ROLES.has(r)) {
                                setCompanyId("");
                                setCommunityIds([]);
                              } else if (companyId) {
                                const neededKind = r === "property_manager" ? "management_company" : "contractor";
                                const currentCo = overview.companies.find((c) => c.id === companyId);
                                if (currentCo && currentCo.kind !== neededKind) {
                                  setCompanyId("");
                                }
                              }
                              if (!COMMERCIAL_ROLES.has(r)) {
                                setOrganizationId("");
                              }
                            }}
                            data-testid={`card-role-${r}`}
                          >
                            <span className="usr-role-card-head">
                              <span
                                className="usr-role-dot"
                                style={{ background: roleColorVar(r) }}
                                aria-hidden="true"
                              />
                              <strong>{roleLabel(r)}</strong>
                            </span>
                            <span className="usr-role-card-desc">
                              {m.who} Sees: {m.sees}.
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : step === "works_for" && role ? (
            <div className="usr-stack" data-testid="step-works-for">
              {(role === "hoa_admin" || role === "hoa_member") && (
                <>
                  <label className="usr-field">
                    <span>Which HOA?</span>
                    <select
                      className="usr-select"
                      value={hoaCommunityId}
                      onChange={(e) => setHoaCommunityId(e.target.value)}
                      data-testid="select-hoa-community"
                    >
                      <option value="">Choose a property…</option>
                      {overview.communities.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </label>
                  {role === "hoa_admin" && selectedHoaCommunity && hoaUsage.admin && (
                    <div className="usr-notice usr-notice--red" role="alert" data-testid="notice-hoa-admin-limit">
                      {selectedHoaCommunity.name} already has an HOA Admin ({hoaUsage.admin.displayName}). A property
                      can have one. Choose Board Member instead, or change the current HOA Admin first.
                    </div>
                  )}
                  {role === "hoa_member" && selectedHoaCommunity && (
                    hoaUsage.memberCount >= boardLimit ? (
                      <div className="usr-notice usr-notice--red" role="alert" data-testid="notice-hoa-member-limit">
                        {selectedHoaCommunity.name} already has {boardLimit} Board Members, its limit. Change the limit in the community's Settings.
                      </div>
                    ) : (
                      <p className="usr-helper">
                        {hoaUsage.memberCount} of {boardLimit} Board Member places used at {selectedHoaCommunity.name}.
                      </p>
                    )
                  )}
                </>
              )}

              {COMMERCIAL_ROLES.has(role) && (
                <label className="usr-field">
                  <span>Commercial client</span>
                  <select
                    className="usr-select"
                    value={organizationId}
                    onChange={(e) => setOrganizationId(e.target.value)}
                    data-testid="select-client-org"
                  >
                    <option value="">Choose a commercial client…</option>
                    {overview.organizations.map((o) => (
                      <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                  </select>
                </label>
              )}

              {(role === "contractor_manager" || role === "contractor" || role === "property_manager") && (
                <>
                  <label className="usr-field">
                    <span>
                      {role === "property_manager"
                        ? "Management company (optional)"
                        : role === "contractor_manager"
                        ? "Contractor company"
                        : "Contractor company (optional)"}
                    </span>
                    {role === "property_manager" && activeMgmtCompanies.length === 0 ? (
                      <select className="usr-select" disabled value="">
                        <option value="">No management companies yet</option>
                      </select>
                    ) : (
                      <select
                        className="usr-select"
                        value={companyId}
                        onChange={(e) => setCompanyId(e.target.value)}
                        data-testid="select-works-for-company"
                      >
                        <option value="">
                          {role === "contractor_manager" ? "Choose a contractor company…" : "No company"}
                        </option>
                        {(role === "property_manager" ? activeMgmtCompanies : activeContractorCompanies).map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    )}
                  </label>

                  {!addingCompany ? (
                    <div>
                      <button
                        type="button"
                        className="usr-link-btn"
                        onClick={() => {
                          setAddingCompany(true);
                          setNewCompanyName("");
                          createCompany.resetConflict();
                        }}
                        data-testid="button-open-new-company"
                      >
                        + New {role === "property_manager" ? "management" : "contractor"} company
                      </button>
                    </div>
                  ) : (
                    <div className="usr-inline-form" data-testid="form-new-company">
                      <label className="usr-field">
                        <span>Company name</span>
                        <input
                          type="text"
                          className="usr-input"
                          value={newCompanyName}
                          onChange={(e) => setNewCompanyName(e.target.value)}
                          placeholder="Company name"
                          data-testid="input-new-company-name"
                        />
                      </label>
                      {createCompany.formError && (
                        <div className="usr-notice usr-notice--amber" role="alert">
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
                                    onClick={() => {
                                      setCompanyId(m.id);
                                      setAddingCompany(false);
                                      createCompany.resetConflict();
                                    }}
                                    data-testid={`button-use-company-${m.id}`}
                                  >
                                    Use this one
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="usr-form-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={createCompany.isPending}
                          onClick={() => void handleCreateCompany(false)}
                          data-testid="button-add-company"
                        >
                          {createCompany.isPending ? "Adding…" : "Add company"}
                        </button>
                        {createCompany.canCreateAnyway && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={createCompany.isPending}
                            onClick={() => void handleCreateCompany(true)}
                            data-testid="button-create-company-anyway"
                          >
                            Create anyway
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setAddingCompany(false);
                            createCompany.resetConflict();
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {ROLE_META[role].worksForHelp && (
                <p className="usr-helper">{ROLE_META[role].worksForHelp}</p>
              )}
            </div>
          ) : step === "properties" ? (
            <div className="usr-stack" data-testid="step-properties">
              <p className="usr-step-intro">
                Which properties does {displayName.trim() || "this person"} work on? They will only see these.
              </p>
              {selectedCompany && coworkerProps.length > 0 && (
                <div>
                  <button
                    type="button"
                    className="usr-link-btn"
                    onClick={() => setCommunityIds(coworkerProps)}
                    data-testid="button-use-company-properties"
                  >
                    Use the same properties as {selectedCompany.name}
                  </button>
                </div>
              )}
              <PropertyChecklist
                communities={overview.communities}
                selectedIds={communityIds}
                onChange={setCommunityIds}
              />
            </div>
          ) : step === "signin" ? (
            <div className="usr-stack" data-testid="step-signin">
              <label className="usr-field">
                <span>Full name</span>
                <input
                  type="text"
                  className="usr-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                  data-testid="input-add-name"
                />
              </label>
              <label className="usr-field">
                <span>Email (they sign in with this)</span>
                <input
                  type="email"
                  className="usr-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@company.com"
                  data-testid="input-add-email"
                />
              </label>
              <div className="usr-field">
                <label htmlFor="usr-add-pw">Temporary password</label>
                <div className="usr-pw-row">
                  <input
                    id="usr-add-pw"
                    type="text"
                    className="usr-input usr-mono"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    data-testid="input-add-password"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setPassword(generatePassword())}
                    data-testid="button-generate-add-password"
                  >
                    Generate
                  </button>
                </div>
                <ul className="usr-pw-checks">
                  <li className={pwChecks.lengthOk ? "is-ok" : ""}>At least 12 characters</li>
                  <li className={pwChecks.notEmailOk ? "is-ok" : ""}>Not the same as the email</li>
                  <li>Not a common password</li>
                </ul>
              </div>
              <label className="usr-checkbox-row">
                <input
                  type="checkbox"
                  checked={mustChangePassword}
                  onChange={(e) => setMustChangePassword(e.target.checked)}
                  data-testid="checkbox-must-change-password"
                />
                <span>Ask them to choose their own password the first time they sign in</span>
              </label>
              <p className="usr-helper">
                VRTSync doesn't send email yet, so you give them the password yourself (text or in person).
              </p>
            </div>
          ) : step === "check" && role ? (
            <div className="usr-stack" data-testid="step-check">
              {submitError && (
                <div className="usr-notice usr-notice--red" role="alert" data-testid="add-user-error">
                  <div>{submitError.message}</div>
                  {submitError.fixStep && (
                    <button
                      type="button"
                      className="usr-link-btn"
                      onClick={() => setStep(submitError.fixStep!)}
                    >
                      {submitError.fixLabel ?? "Go back and fix"}
                    </button>
                  )}
                </div>
              )}

              <div className="usr-done-card">
                <div className="usr-kv">
                  <span className="usr-kv-k">Name</span>
                  <span className="usr-kv-v">{displayName.trim()}</span>
                </div>
                <div className="usr-kv">
                  <span className="usr-kv-k">Email</span>
                  <span className="usr-kv-v">{email.trim().toLowerCase()}</span>
                </div>
                <div className="usr-kv">
                  <span className="usr-kv-k">Role</span>
                  <span className="usr-kv-v">
                    <span className="usr-role-badge" style={{ ["--role-color" as string]: roleColorVar(role) }}>
                      <span className="usr-role-dot" aria-hidden="true" />
                      {roleLabel(role)}
                    </span>
                  </span>
                </div>
                {selectedCompany && (
                  <div className="usr-kv">
                    <span className="usr-kv-k">Company</span>
                    <span className="usr-kv-v">{selectedCompany.name}</span>
                  </div>
                )}
                {selectedHoaCommunity && (
                  <div className="usr-kv">
                    <span className="usr-kv-k">HOA property</span>
                    <span className="usr-kv-v">{selectedHoaCommunity.name}</span>
                  </div>
                )}
                {selectedOrg && (
                  <div className="usr-kv">
                    <span className="usr-kv-k">Commercial client</span>
                    <span className="usr-kv-v">{selectedOrg.name}</span>
                  </div>
                )}
                {PROPERTY_ASSIGNABLE_ROLES.has(role) && (
                  <div className="usr-kv usr-kv--stack">
                    <span className="usr-kv-k">Properties</span>
                    {selectedCommunities.length === 0 ? (
                      <div className="usr-notice usr-notice--amber">
                        None. They will see nothing until you add some.
                      </div>
                    ) : (
                      <div className="usr-prop-tags">
                        {selectedCommunities.map((c) => (
                          <span key={c.id} className="usr-prop-tag">{c.name}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <p className="usr-sees-line">
                <strong>They will see:</strong> {ROLE_META[role].sees}.
              </p>
            </div>
          ) : null}
        </div>

        <footer className="usr-drawer-foot">
          {doneInfo ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={resetAll}
                data-testid="button-add-another"
              >
                Add another
              </button>
              <button
                type="button"
                className="btn btn-primary usr-foot-done"
                onClick={onClose}
                data-testid="button-add-done"
              >
                Done
              </button>
            </>
          ) : (
            <>
              {step !== "role" ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={goBack}
                  data-testid="button-add-back"
                >
                  Back
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={onClose}
                  data-testid="button-add-cancel"
                >
                  Cancel
                </button>
              )}

              {step === "check" ? (
                <button
                  type="button"
                  className="btn btn-primary usr-foot-done"
                  disabled={createUser.isPending}
                  onClick={() => void handleSubmit()}
                  data-testid="button-create-user"
                >
                  {createUser.isPending ? "Creating…" : "Create user"}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary usr-foot-done"
                  disabled={!canProceed}
                  onClick={goNext}
                  data-testid="button-add-next"
                >
                  Next
                </button>
              )}
            </>
          )}
        </footer>
      </aside>
    </div>
  );
}
