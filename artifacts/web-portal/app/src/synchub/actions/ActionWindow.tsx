import { useRef, useState, useEffect, type ReactNode } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useFocusTrap } from "../../schedule/useFocusTrap";
import { ApiError } from "../../api";
import { useMe } from "../../session";
import { CategoryTile } from "../Row";
import { buildQuery, parseQuery, dollars, KIND_LABEL, type Kind } from "../model";
import { changes, getItem, useHubList, type ActionKey, type HubItem } from "../api";
import { openAction, useActiveAction } from "./register";
import { validate, today, type Draft } from "./validate";
import { payload } from "./payload";
import type { Props } from "./Fields";
import { Route, useOptions } from "./Route";
import { Reroute } from "./Reroute";
import { NotOurs } from "./NotOurs";
import { HandledOutside } from "./HandledOutside";
import { Cancel } from "./Cancel";
import { Reopen } from "./Reopen";
import { Complete } from "./Complete";
import { CrewDone } from "./CrewDone";
import { PlanDate } from "./PlanDate";
import { Price } from "./Price";
import { Acknowledge } from "./Acknowledge";
import { AssignCrew } from "./AssignCrew";
import { Screen } from "./Screen";
import { Decide } from "./Decide";
import { Override } from "./Override";
export function refresh(cache: QueryClient, id: string, lost = false) {
  for (const key of [["list"], ["needs-you"], ["history", id], ...(lost ? [] : [["item", id]])])
    void cache.invalidateQueries({ queryKey: ["synchub", ...key] });
}
type WindowProps = {
  title: string;
  kicker: string;
  item?: HubItem;
  summary: string;
  primaryLabel: string;
  primaryTone?: "red" | "teal";
  secondary?: string;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
  missing: string[];
  tried: () => void;
  progress?: string;
};
export function ActionWindow({
  title,
  kicker,
  item,
  summary,
  primaryLabel,
  primaryTone = "teal",
  secondary = "Cancel",
  onSubmit,
  onClose,
  children,
  missing,
  tried,
  progress,
}: WindowProps) {
  const ref = useRef<HTMLDivElement>(null),
    body = useRef<HTMLDivElement>(null),
    lock = useRef(false);
  const [busy, save] = useState(false),
    [error, show] = useState(""),
    [retry, again] = useState(false),
    [clicked, mark] = useState(false);
  const close = () => {
    if (!lock.current) onClose();
  };
  const trap = useFocusTrap(ref, close);
  const alert = () =>
    requestAnimationFrame(() => {
      body.current?.scrollTo(0, 0);
      body.current?.querySelector<HTMLElement>("[role=alert]")?.focus();
    });
  async function submit() {
    if (lock.current) return;
    tried();
    mark(true);
    show("");
    again(false);
    if (missing.length) {
      alert();
      return;
    }
    lock.current = true;
    save(true);
    ref.current?.focus();
    try {
      await onSubmit();
    } catch (e) {
      const failed = !(e instanceof ApiError) || !e.status || e.status >= 500;
      again(failed);
      show(failed ? "Couldn't save. Nothing changed." : e.message);
      alert();
    } finally {
      lock.current = false;
      save(false);
    }
  }
  return (
    <div className="vrt-synchub aw-bg">
      <div
        className="aw"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="action-window"
        tabIndex={-1}
        ref={ref}
        onKeyDown={trap}
        aria-busy={busy}
      >
        <header>
          <div>
            <small>
              {kicker}
              {item ? " · #" + item.number : ""}
            </small>
            <h2>{title}</h2>
          </div>
          <button aria-label="Close" data-testid="aw-close" disabled={busy} onClick={close}>
            ×
          </button>
        </header>
        {item && (
          <div className="aw-strip">
            <CategoryTile row={item} />
            <div>
              <b>{item.title}</b>
              <small>
                #{item.number} · {KIND_LABEL[item.type as Kind]} · {item.status.label}
              </small>
            </div>
          </div>
        )}
        <div className="aw-body" ref={body} inert={busy}>
          {(error || (clicked && missing.length > 0)) && (
            <div className="danger" role="alert" tabIndex={-1} data-testid="aw-error">
              {error || "A few things are missing: " + missing.join(", ")}
            </div>
          )}
          {children}
        </div>
        <footer>
          <small role="status">{busy ? progress || "Saving…" : summary}</small>
          <button className="btn btn-secondary" data-testid="aw-back" disabled={busy} onClick={close}>
            {secondary}
          </button>
          {primaryLabel && (
            <button
              className={"btn btn-primary " + primaryTone}
              data-testid="aw-submit"
              disabled={busy}
              onClick={submit}
            >
              {busy ? <span className="aw-spinner" /> : retry ? "Try again" : primaryLabel}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
const components = {
  route: Route,
  reroute: Reroute,
  not_ours: NotOurs,
  handled_outside: HandledOutside,
  cancel: Cancel,
  reopen: Reopen,
  complete: Complete,
  crew_done: CrewDone,
  acknowledge: Acknowledge,
  plan: PlanDate,
  assign_crew: AssignCrew,
  send_price: Price,
  screen: Screen,
  approve: Decide,
  decline: Decide,
  override: Override,
};
function copy(p: Props, company: string): [string, string, string, string] {
  const i = p.item,
    amount = dollars(i.price?.cents || 0),
    invoice = i.status.key === "work_done";
  switch (p.action) {
    case "route":
      return [
        "Send it to a contractor",
        "Send",
        company
          ? `${company}'s Account Manager is told` +
            (p.role === "hoa_admin" ? ". The Property Manager is told too" : "")
          : "Choose a contractor",
        "Sent to " + company,
      ];
    case "reroute":
      return ["Move it to another contractor", "Move it", "Starts again at Submitted", "Moved to " + company];
    case "not_ours":
      return [
        "Not ours",
        "Send back",
        "It goes back to the Property Manager to route. You'll lose access to it.",
        "Sent back to route.",
      ];
    case "handled_outside":
      return [
        "Handled outside VRTSync",
        "Close item",
        "Closes the item. It moves to Done and closed.",
        "Handled outside VRTSync",
      ];
    case "cancel":
      return ["Cancel this item", "Cancel item", "Everyone on it is told.", "Item cancelled"];
    case "reopen":
      return ["Reopen this item", "Reopen", "Back to " + i.contractor?.name, "Item reopened"];
    case "plan":
      return [
        i.plannedDate ? "Change the date" : "Set the date",
        "Save date",
        "Only people who read the note are alerted.",
        "Date updated",
      ];
    case "acknowledge":
      return ["Acknowledge", "Acknowledge", "The sender is told.", "Acknowledged"];
    case "assign_crew":
      return ["Assign crew", "Save crew", "One Crew Supervisor", "Crew updated"];
    case "send_price":
      return [
        i.price ? "Change price" : "Add a price",
        "Send price",
        i.price ? "Approval starts over." : "Goes for approval",
        "Price sent",
      ];
    case "approve":
      return ["Approve this price", "Approve " + amount, "The contractor can start.", "Approved " + amount];
    case "decline":
      return [
        "Decline this price",
        p.d.v.mode === "revise" ? "Ask for a revised price" : "Decline and close",
        "The contractor is told.",
        p.d.v.mode === "revise" ? "Revision requested" : "Price declined",
      ];
    case "screen":
      return ["Screen for the HOA Admin", "Send recommendation", "The HOA Admin decides.", "Recommendation sent"];
    case "override":
      return ["Staff override", "Record override", "Requires confirmation.", "Override recorded"];
    case "crew_done":
      return ["Mark done", "Mark done", "Your office adds the invoice.", "Work done"];
    case "complete":
      return [
        invoice ? "Add the invoice" : "Mark completed",
        invoice ? "Add invoice" : "Mark completed",
        "Moves to Completed.",
        "Completed",
      ];
  }
}
function Editor({ initial, action, toast }: { initial: HubItem; action: ActionKey; toast: (s: string) => void }) {
  const [item, update] = useState(initial),
    role = useMe().data!.user.role;
  const cache = useQueryClient(),
    [, go] = useLocation(),
    search = useSearch();
  const [d, edit] = useState<Draft>(() => ({
    v: {
      completedOn: today(),
      plannedDate: item.plannedDate || "",
      ...(action === "acknowledge" ? { crewUserId: "" } : {}),
      pick: item.plannedDate ? "yes" : "no",
    },
    photos: [],
    pdf: null,
    confirmed: false,
  }));
  const [urls] = useState(() => new Map<string, string>()),
    [progress, report] = useState(""),
    [confirmation, confirm] = useState<string[]>(),
    [tried, check] = useState(false);
  const patch = (change: Partial<Draft>) => edit((old) => ({ ...old, ...change }));
  const options = useOptions(item, ["route", "reroute"].includes(action)).data?.options;
  const info = useHubList(["acknowledge", "send_price"].includes(action) ? item.communityId : "", parseQuery(""))
    .data?.pages[0];
  const empty = action === "route" && options?.length === 0;
  const errors = empty ? {} : validate(action, item, d, !!confirmation || action === "override");
  const switchTo = (key: ActionKey) => openAction({ key, item });
  const p: Props = {
    item,
    d,
    action,
    patch,
    set: (name, value) => patch({ v: { ...d.v, [name]: value } }),
    role,
    limit: info?.community.approvalLimitCents,
    crewOn: info?.viewer.crewFeatures ?? undefined,
    confirmation,
    switchTo,
    errors: tried ? errors : errors.instructions ? { instructions: errors.instructions } : {},
  };
  const [title, label, summary, success] = copy(
    p,
    options?.find((o) => o.companyId === d.v.companyId)?.name || "",
  );
  const Component = components[action];
  const red =
    action === "override" ||
    action === "cancel" ||
    !!confirmation ||
    (action === "decline" && d.v.mode === "close");
  async function submit() {
    if (empty) {
      switchTo("handled_outside");
      return;
    }
    if (!item.actions.some((a) => a.key === action))
      throw new ApiError(403, "This action is no longer available.");
    try {
      const fields = await payload(p, urls, report);
      report("Saving…");
      const result = await changes[action](item.id, { ...fields, version: item.version });
      const lost = action === "not_ours";
      openAction(null);
      if (lost) {
        go("/synchub" + buildQuery(search, { item: null }), { replace: true });
        cache.removeQueries({ queryKey: ["synchub", "item", item.id] });
        cache.removeQueries({ queryKey: ["synchub", "history", item.id] });
      } else cache.setQueryData(["synchub", "item", item.id], result);
      refresh(cache, item.id, lost);
      toast(success);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const data = e.data as { needsConfirm?: boolean; alreadyDone?: string[]; version?: number };
        if (data?.needsConfirm) {
          confirm(data.alreadyDone || []);
          patch({ confirmed: false });
          requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-testid=aw-confirm]")?.focus());
          return;
        }
        if (data?.version != null || /price changed/i.test(e.message)) {
          const fresh = await getItem(item.id);
          update(fresh);
          cache.setQueryData(["synchub", "item", item.id], fresh);
          confirm(undefined);
          patch({
            confirmed: false,
            ...(action === "override" && fresh.price?.overLimit !== item.price?.overLimit
              ? { v: { ...d.v, authorizedByUserId: "" } }
              : {}),
          });
          throw new ApiError(409, "Someone else just changed this item. Check it and try again.");
        }
      }
      throw e;
    } finally {
      report("");
    }
  }
  return (
    <ActionWindow
      title={title}
      kicker={item.actions.find((a) => a.key === action)?.label || title}
      item={item}
      primaryLabel={
        empty ? (item.actions.some((a) => a.key === "handled_outside") ? "Handled outside VRTSync" : "") : label
      }
      primaryTone={red ? "red" : "teal"}
      summary={empty ? "" : summary}
      secondary={action === "cancel" ? "Keep it" : "Cancel"}
      onClose={() => openAction(null)}
      onSubmit={submit}
      missing={Object.values(errors)}
      tried={() => check(true)}
      progress={progress}
    >
      <Component {...p} />
    </ActionWindow>
  );
}
export function ActionHost({ toast }: { toast: (s: string) => void }) {
  const active = useActiveAction();
  const [path] = useLocation(),
    query = useSearch();
  useEffect(() => () => openAction(null), [path, query]);
  return active ? (
    <Editor key={active.item.id + active.key} action={active.key} initial={active.item} toast={toast} />
  ) : null;
}
