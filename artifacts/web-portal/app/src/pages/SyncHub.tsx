import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { CreatePanel } from "../synchub/create/CreatePanel";
import { errorMessage } from "../api";
import { useCommunity } from "../community";
import { isHoa, useMe } from "../session";
import { ALL } from "../synchub/api";
import { List } from "../synchub/List";
import { buildQuery, viewerKind } from "../synchub/model";

export default function SyncHubPage() {
  const { ready, activeId, active, error, retry, setActive } = useCommunity();
  const me = useMe();
  const role = me.data?.user.role ?? "";
  const viewer = viewerKind(role);

  const search = useSearch(),
    params = new URLSearchParams(search);
  const [, navigate] = useLocation();
  const kind = params.get("new"),
    follow = params.get("followUp");
  const item = params.get("item");
  const [denied, setDenied] = useState(false);
  // The property opened from the list across all of them, so there is a way back.
  const [cameFromAll, setCameFromAll] = useState<string | null>(null);
  const allowed = viewer !== "crew" && viewer !== "board";
  const close = (itemId: string | null = null) =>
    navigate("/synchub" + buildQuery(search, { new: null, asset:null, followUp: null, item: itemId }), { replace: true });
  useEffect(() => {
    if (!ready || !kind) return;
    if (!allowed) {
      setDenied(true);
      close();
    } else if (item) navigate("/synchub" + buildQuery(search, { item: null }), { replace: true });
  }, [ready, kind, allowed, item]);
  let body;
  const title = (
    <div className="page-header">
      <h1 data-testid="text-page-title">SyncHub</h1>
    </div>
  );
  if (me.isPending || (!ready && !error))
    body = (
      <>
        {title}
        <div className="vrt-state-card" data-testid="state-page-loading">
          Loading SyncHub…
        </div>
      </>
    );
  else if (!ready)
    body = (
      <>
        {title}
        <div className="vrt-state-card" data-testid="state-community-error">
          <p className="vrt-state-copy">{errorMessage(error, "Communities could not load.")}</p>
          <button type="button" className="btn btn-primary" onClick={retry} data-testid="button-retry-communities">
            Retry
          </button>
        </div>
      </>
    );
  else
    body = (
      <List
        key={activeId ?? ALL}
        communityId={activeId ?? ALL}
        communityName={active?.name ?? "All properties"}
        viewer={viewer}
        company={me.data?.user.companyName || "your company"}
        onProperty={(id) => {
          setCameFromAll(id);
          setActive(id);
          document.getElementById("page-content")?.scrollTo(0, 0);
        }}
        onBack={activeId && cameFromAll === activeId ? () => setActive(null) : undefined}
        // HOA roles belong to one property, so they have no other to choose.
        onLeave={
          isHoa(role) || !activeId
            ? undefined
            : () => {
                setActive(null);
                // The property list is out of date too. Someone with only this one can't clear it until it is.
                retry();
              }
        }
      />
    );
  return (
    <section
      className="vrt-page vrt-synchub"
      aria-label="SyncHub"
      onKeyDown={(event) => {
        // Nested dialogs consume Escape. An unhandled second Escape can arrive
        // after thumbnail focus returns but before the item trap reactivates.
        if (event.key === "Escape" && item && !kind && !event.defaultPrevented) {
          event.stopPropagation();
          close();
        }
      }}
    >
      {denied && (
        <div className="vrt-state-card" role="alert">
          You can't send work orders here{" "}
          <button className="linkbtn" data-testid="dismiss-create-denied" onClick={() => setDenied(false)}>
            Dismiss
          </button>
        </div>
      )}
      {body}
      {ready && allowed && !item && (kind === "service_request" || kind === "extra_work") && (
        <CreatePanel key={kind + follow} kind={kind} viewer={viewer} follow={follow} close={close} />
      )}
    </section>
  );
}

