import { ApiError } from "../../api";
import type { ViewerKind } from "../model";
export function ItemState({
  viewer,
  error,
  retry,
  close,
}: {
  viewer: ViewerKind;
  error: Error | null;
  retry: () => void;
  close: () => void;
}) {
  const missing = error instanceof ApiError && error.status === 404;
  const text =
    viewer === "am"
      ? "This work order isn't routed to your company, or it was moved to another contractor."
      : viewer === "crew"
        ? "You're not on this job."
        : "This work order doesn't exist or the link is old.";
  return (
    <div className="vrt-state-card" data-testid="item-state">
      {error ? (
        <>
          <p role="alert">{missing ? text : "Couldn't load this work order"}</p>
          {!missing && (
            <button className="btn btn-primary" data-testid="retry-item" onClick={retry}>
              Try again
            </button>
          )}
        </>
      ) : (
        <div className="ib-skeleton" aria-label="Loading work order" aria-busy="true">
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
      <button className="btn" onClick={close} data-testid="back-item">
        Back to SyncHub
      </button>
    </div>
  );
}
