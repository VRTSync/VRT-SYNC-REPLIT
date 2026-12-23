import {useSearch} from "wouter";
import { ItemPanel } from "../synchub/item/ItemView";
import { errorMessage } from "../api";
import { useCommunity } from "../community";
import { isHoa, useMe } from "../session";
import { useNeedsYou } from "../synchub/api";
import { List } from "../synchub/List";
import { offersNeedsMe, viewerKind } from "../synchub/model";
import { PropertyPicker } from "../ui/PropertyPicker";

export default function SyncHubPage() {
  const { ready, activeId, active, error, retry, setActive } = useCommunity();
  const me = useMe();
  const role = me.data?.user.role ?? "";
  const viewer = viewerKind(role);

  const item=new URLSearchParams(useSearch()).get('item');
  let body;
  const title = <div className="page-header"><h1 data-testid="text-page-title">SyncHub</h1></div>;
  if (me.isPending || (!ready && !error)) body = <>{title}<div className="vrt-state-card" data-testid="state-page-loading">Loading SyncHub…</div></>;
  else if (!ready) body = <>{title}<div className="vrt-state-card" data-testid="state-community-error">
    <p className="vrt-state-copy">{errorMessage(error, "Communities could not load.")}</p>
    <button type="button" className="btn btn-primary" onClick={retry} data-testid="button-retry-communities">Retry</button>
  </div></>;
  else if (!activeId) body = <>{item && <ItemPanel id={item}/>}<PickProperty counted={offersNeedsMe(viewer)} /></>;
  else body = (
    <List
      key={activeId}
      communityId={activeId}
      communityName={active?.name ?? ""}
      viewer={viewer}
      company={me.data?.user.companyName || "your company"}
      // HOA roles belong to one property, so they have no other to choose.
      onLeave={isHoa(role) ? undefined : () => {
        setActive(null);
        // The property list is out of date too. Someone with only this one can't clear it until it is.
        retry();
      }}
    />
  );
  return <section className="vrt-page vrt-synchub" aria-label="SyncHub">{body}</section>;
}

function PickProperty({ counted }: { counted: boolean }) {
  const waiting = useNeedsYou(counted).data?.communities ?? [];
  return (
    <PropertyPicker pageTitle="SyncHub" subjectLabel="work orders" badgeFor={(id) => {
      const count = waiting.find((c) => c.id === id)?.count;
      return count ? <span className="sh-waiting" data-testid={"badge-waiting-" + id}>{count} waiting on you</span> : null;
    }} />
  );
}
