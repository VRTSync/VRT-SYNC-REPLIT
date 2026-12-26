import { editor } from "./panels/Overview";
export function Loading() {
  return (
    <div className="mp-loading" role="status">
      Loading the map
    </div>
  );
}
export function Failure({ retry }: { retry: () => void }) {
  return (
    <div className="mp-notice" role="alert">
      Couldn't load the map{" "}
      <button data-testid="map-retry" onClick={retry}>
        Try again
      </button>
    </div>
  );
}
export function Empty({ edit }: { edit?: string }) {
  return (
    <section className="mp-empty">
      <b>Nothing is mapped yet</b>
      {edit ? (
        <a data-testid="start-map" href={editor(edit)}>
          Start the map
        </a>
      ) : (
        <p>VRTSync Staff are still setting up this property's map.</p>
      )}
    </section>
  );
}
