import { useBadge, canAsk, useParam } from "../support/common";
import { storageGet, storageSet } from "../storage";
import { forwardRef, useEffect, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { roleLabel } from "@workspace/roles";
import { api, errorMessage } from "../api";
import { useCommunity } from "../community";
import { plusActionsFor } from "../nav";
import { initials, isHoa, isStaff, type Me } from "../session";
import { CommunitySwitcher } from "./CommunitySwitcher";
import { Menu } from "./Menu";
import { Notifications } from "./Notifications";
import { Search } from "./Search";
import { Icon } from "./icons";

function HoaLabel() {
  const c = useCommunity();
  return (
    <div className="topbar-community-label vrt-fixed-community" data-testid="text-active-community">
      <Icon name="home" size={16} />
      <span>{c.fixedLabel ?? "Your community"}</span>
    </div>
  );
}

function ProfileMenu({ me }: { me: Me }) {
  const qc = useQueryClient();
  const name = me.user.displayName || me.user.username || "User";
  const {waiting} = useBadge(), help = useParam("help");
  const label = roleLabel(me.user.role);
  const logout = useMutation({
    mutationFn: () => api<unknown>("/api/auth/logout", { method: "POST" }),
    onSuccess: () => {
      qc.clear();
      window.location.assign("/web/login");
    },
  });
  return (
    <Menu
      wrapperClassName="vrt-profile"
      buttonClassName="user-profile-chip"
      buttonLabel={"Account menu for " + name + ", " + label}
      buttonTestId="button-profile"
      panelLabel="Account"
      panelStyle={{ width: 260 }}
      onOpenChange={() => logout.reset()}
      buttonContent={
        <>
          <span className="user-avatar" aria-hidden="true">
            {me.user.avatarUrl ? <img src={me.user.avatarUrl} alt="" /> : initials(name)}
          </span>
          <span className="vrt-chip-text">
            <span className="user-name" data-testid="text-user-name">
              {name}
            </span>
            <span className="user-role-tag" data-testid="text-user-role">
              {label}
            </span>
          </span>
          <Icon name="caret" size={14} className="vrt-caret vrt-chip-caret" />
        </>
      }
    >
      {({close}) => (
        <>
          <div className="vrt-profile-head">
            <div className="vrt-profile-name">{name}</div>
            <div className="vrt-profile-role">{label}</div>
            {me.user.companyName && (
              <div className="vrt-profile-company" data-testid="text-company-name">
                {me.user.companyName}
              </div>
            )}
          </div>
          <div className="tb-menu-divider" />
          {canAsk(me.user.role) && <button className="tb-menu-item vrt-menu-btn" role="menuitem" data-testid="account-help" onClick={()=>{close(false);help.set('ask')}}><Icon name="inbox" size={16}/><span className="tb-menu-item-label">Get help</span>{!!waiting && <b data-testid="badge-account-help">{waiting}</b>}</button>}
          <Link
            role="menuitem"
            className="tb-menu-item"
            href="/account"
            onClick={() => close(false)}
            data-testid="link-account-settings"
          >
            <Icon name="settings" size={16} />
            <span className="tb-menu-item-label">Account settings</span>
          </Link>
          <button
            type="button"
            role="menuitem"
            className="tb-menu-item tb-menu-item--danger vrt-menu-btn"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
            data-testid="button-logout"
          >
            <Icon name="logout" size={16} />
            <span className="tb-menu-item-label">{logout.isPending ? "Logging out" : "Log out"}</span>
          </button>
          {logout.error && (
            <div className="vrt-inline-error" role="alert">
              {errorMessage(logout.error, "Couldn't log out. Try again.")}
            </div>
          )}
        </>
      )}
    </Menu>
  );
}

interface TopBarProps {
  me: Me | null;
  narrow: boolean;
  drawerOpen: boolean;
  onMenu: () => void;
}

export const TopBar = forwardRef<HTMLButtonElement, TopBarProps>(function TopBar(
  { me, narrow, drawerOpen, onMenu },
  menuRef,
) {
  const role = me?.user.role ?? "";

  return (
    <header id="topbar" data-testid="topbar">
      <div className="topbar-left vrt-topbar-left">
        {narrow && me && (
          <button
            ref={menuRef}
            type="button"
            className="topbar-icon-btn vrt-menu-toggle"
            aria-label="Open navigation"
            aria-controls="sidebar"
            aria-expanded={drawerOpen}
            onClick={onMenu}
            data-testid="button-open-drawer"
          >
            <Icon name="menu" />
          </button>
        )}
        {me && (isHoa(role) ? <HoaLabel /> : <CommunitySwitcher staff={isStaff(role)} />)}
        {me && <Search role={role} />}
      </div>
      {me && (
        <div className="topbar-right">
          <CreateMenu key={me.user.id} me={me} />
          <Notifications role={role} />
          <div className="topbar-divider" aria-hidden="true" />
          <ProfileMenu me={me} />
        </div>
      )}
    </header>
  );
});

function CreateMenu({ me }: { me: Me }) {
  const { role, id } = me.user;
  const actions = plusActionsFor(role);
  const [location] = useLocation();
  const key = `vrt-create-note-${id}`;
  const tip = useId();
  const [note, setNote] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setNote(location === "/" && actions.length > 0 && storageGet(key) !== "dismissed" && storageSet(key, "shown"));
  }, [key, actions.length, location]);
  function dismiss() {
    storageSet(key, "dismissed");
    setNote(false);
  }
  useEffect(() => {
    if (!note) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector('[aria-modal="true"],dialog[open]')) dismiss();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [note, key]);
  if (!actions.length) return null;
  return (
    <div className={"d-create vrt-hub" + (note ? " first" : "")}>
      <Menu
        buttonClassName="d-trigger"
        buttonLabel="Create"
        buttonTestId="button-plus"
        panelLabel="What do you need?"
        describedBy={!open ? tip : undefined}
        onOpenChange={(v) => {
          setOpen(v);
          if (v) dismiss();
        }}
        buttonContent={
          <>
            <Icon name="plus" size={19} />
            <span>Create</span>
          </>
        }
      >
        {({ close }) => (
          <>
            <div className="tb-menu-header">What do you need?</div>
            {actions.map((a, i) => {
              const props = {
                role: "menuitem",
                className: "tb-menu-item",
                href: a.href,
                "data-testid": "link-plus-" + a.label.toLowerCase().replace(/\s+/g, "-"),
                style: { animationDelay: `${i * 50}ms` },
              };
              const content = (
                <>
                  <span
                    className={
                      "d-action-icon " + (a.tone === "service" ? "ty-sr" : a.tone === "extra" ? "ty-xw" : "")
                    }
                  >
                    <Icon name={a.icon} size={18} />
                  </span>
                  <span>
                    <b>{a.label}</b>
                    <small>{a.hint}</small>
                  </span>
                </>
              );
              return a.app ? (
                <Link key={a.href} {...props} onClick={() => close(false)}>
                  {content}
                </Link>
              ) : (
                <a key={a.href} {...props}>
                  {content}
                </a>
              );
            })}
          </>
        )}
      </Menu>
      {!open &&
        (note ? (
          <div id={tip} className="d-note" data-testid="create-note">
            <b>Start here</b>
            <p>
              {isStaff(role)
                ? "Add a work order, a user or a community from any page."
                : role === "contractor_manager"
                  ? "Log work for a property, or send a price for an extra job, from any page."
                  : "Report something that needs fixing, or ask for a price on extra work, from any page."}
            </p>
            <button type="button" className="btn btn-primary" data-testid="dismiss-create" onClick={dismiss}>
              Got it
            </button>
          </div>
        ) : (
          <div id={tip} role="tooltip" className="d-tip">
            <b>Create something new</b>
            <br />
            {actions.map((a) => a.label).join(" · ")}
          </div>
        ))}
    </div>
  );
}
