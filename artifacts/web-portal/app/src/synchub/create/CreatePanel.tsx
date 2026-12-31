import { readArea } from "../../map/tools/areaState";
import { checking, readWater } from "../../water/start";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { bounds, coords, features, usable, inventory, spot, type Inventory, type Item } from "../../map/data";
import type { Feature, FeatureCollection } from "geojson";
import { api, ApiError, errorMessage } from "../../api";
import { useCommunity } from "../../community";
import { useMapConfig } from "../../dashboard/useDashboard";
import { newPending, type PendingPhoto } from "../../schedule/api";
import { useFocusTrap } from "../../schedule/useFocusTrap";
import { Icon, type IconName } from "../../shell/icons";
import { getItem, getRouteOptions, useHubList, type HubItem, type HubRow, type RouteOption } from "../api";
import {
  buildQuery,
  CATEGORIES,
  CATEGORY_LABEL,
  KINDS,
  KIND_LABEL,
  nextStep,
  parseQuery,
  offersNeedsMe,
  type Kind,
  type Category,
  type ViewerKind,
} from "../model";
import { groupOf } from "@workspace/layer-colors";
import { CategoryIcon } from "../CategoryTile";
import { Row } from "../Row";
import { RoutePreview } from "./RoutePreview";
import { cents, validate, type Draft } from "./validate";
import { send } from "./send";
import { useMe } from "../../session";
import { clearDraft, draftKey, readDraft, saveDraft } from "../drafts";
const PinPicker = lazy(() => import("./PinPicker"));
type Props = { kind: Kind; viewer: ViewerKind; follow: string | null; close: (id?: string | null) => void };
export function CreatePanel(props: Props) {
  const { follow, close } = props;
  const { activeId, setActive, communities } = useCommunity();
  const parent = useQuery({
    queryKey: ["synchub", "item", follow],
    queryFn: ({ signal }) => getItem(follow!, signal),
    enabled: !!follow,
    retry: false,
  });
  const [round, reset] = useState(0);
  const source = parent.data;
  const canFollow =
    source?.actions.some((a) => a.key === "follow_up") &&
    communities.some((c) => c.id === source.communityId);
  useEffect(() => {
    if (follow && source && canFollow && source.communityId !== activeId) setActive(source.communityId);
  }, [follow, source, canFollow, activeId, setActive]);
  if (follow && (parent.isError || !source || !canFollow || activeId !== source.communityId))
    return (
      <div className="ib-shade">
        <div className="ib-panel">
          <div className="vrt-state-card">
            {parent.isError || (source && !canFollow)
              ? "You can't start a follow-up here."
              : "Loading work order…"}{" "}
            <button className="btn" data-testid="cancel-follow" onClick={() => close()}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  return (
    <Linked key={round} {...props} parent={follow ? source : undefined} reset={() => reset(round + 1)} />
  );
}
type EditorProps = Props & { parent?: HubItem; reset: () => void };
function Linked(props: EditorProps) {
  const { activeId } = useCommunity();
  const search = useSearch();
  const [initial] = useState(() => ({
    id: activeId,
    asset: props.parent ? props.parent.asset?.id : new URLSearchParams(search).get("asset"),
  }));
  const [changed, change] = useState(false);
  useEffect(() => {
    if (activeId !== initial.id) change(true);
  }, [activeId, initial]);
  const lookup = initial.asset != null && !changed && activeId === initial.id;
  const query = useQuery({
    queryKey: ["create-map", activeId, initial.asset],
    enabled: lookup && !!activeId,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const asset = inventory(
        await api<Inventory>(`/api/communities/${encodeURIComponent(activeId!)}/map-items`, { signal }),
      ).items.find((i) => i.id === initial.asset);
      if (!asset) return null;
      if (spot(asset) || !asset.feature) return asset;
      const shape = features(
        await api<Feature | FeatureCollection>(
          `/api/map-layers/${encodeURIComponent(asset.feature.layerId)}/geojson`,
          { signal },
        ),
      )[asset.feature.index]?.geometry;
      if (!usable(shape)) return asset;
      const [lng, lat] = bounds(coords(shape)).center;
      return { ...asset, lng, lat };
    },
  });
  if (lookup && activeId && query.isPending)
    return (
      <div className="ib-shade">
        <div className="ib-panel" role="status">
          Loading map item…{" "}
          <button data-testid="cancel-map-load" onClick={() => props.close()}>
            Cancel
          </button>
        </div>
      </div>
    );
  return (
    <Editor
      {...props}
      linked={lookup ? (query.data ?? undefined) : undefined}
      missing={lookup && !query.data}
    />
  );
}
function Heading({ icon, children, note }: { icon: IconName; children: ReactNode; note?: string }) {
  return (
    <h3>
      <Icon name={icon} size={15} />
      {children}
      <small>{note}</small>
    </h3>
  );
}
function Thumbnail({
  photo,
  remove,
  done,
  busy,
}: {
  photo: PendingPhoto;
  remove: () => void;
  done: boolean;
  busy: boolean;
}) {
  const [src, set] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(photo.file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [photo.file]);
  return (
    <div className="cr-photo">
      <img src={src || undefined} alt={photo.file.name} />
      <button
        type="button"
        data-testid={"remove-photo-" + photo.key}
        aria-label={"Remove " + photo.file.name}
        onClick={remove}
      >
        ×
      </button>
      {busy && <progress max={1} value={done ? 1 : undefined} />}
    </div>
  );
}
function Editor({
  kind,
  viewer,
  close,
  parent,
  reset,
  linked,
  missing,
}: EditorProps & { linked?: Item; missing: boolean }) {
  const point = linked && spot(linked);
  const [, navigate] = useLocation(),
    search = useSearch();
  const cache = useQueryClient();
  const { activeId, active, communities, setActive } = useCommunity();
  const id = activeId ?? "",
    am = viewer === "am";
  const [picker] = useState(!id || (!!linked && !parent && communities.length > 1));
  const property = useRef(id);
  const [area] = useState(() => (!parent && !linked && !missing ? readArea(id) : undefined));
  const [water] = useState(() => (!parent && !linked && !missing ? readWater(id) : undefined));
  useEffect(() => {
    if (history.state?.area || history.state?.water) {
      const { area: _, water: __, ...rest } = history.state;
      history.replaceState(rest, "");
    }
  }, []);
  useEffect(() => {
    if (property.current !== id) {
      property.current = id;
      clearAssetParam();
      set((old) => ({
        ...old,
        asset: undefined,
        description: area ? "" : old.description,
        location: null,
        locationText: old.asset ? "" : old.locationText,
        routeTo: "auto",
      }));
    }
  }, [id]);
  // Only a plain new work order is kept. One started from the map or a finished job already knows its details.
  const userId = useMe().data?.user.id;
  const [store] = useState(() =>
    parent || linked || missing || area || water ? null : draftKey(userId, "new", kind),
  );
  const [kept] = useState(() => readDraft<{ property: string; d: Partial<Draft> }>(store));
  const [restored, restore] = useState(!!kept);
  const [d, set] = useState<Draft>(() => ({
    type: (parent?.type as Kind) || kind,
    asset: linked ? { id: linked.id, name: linked.name } : undefined,
    category:
      (parent?.category as Category) ||
      (linked && groupOf(linked.layerKey, linked.subLayerKey).category) ||
      (water && "irrigation") ||
      "",
    title: parent ? ("Follow-up: " + parent.title).slice(0, 120) : (water?.title ?? ""),
    description: area?.description ?? water?.description ?? "",
    locationText: parent?.location.text ?? linked?.name ?? water?.where ?? "",
    location:
      parent?.location.lat != null && parent.location.lng != null
        ? { lat: parent.location.lat, lng: parent.location.lng }
        : point
          ? { lng: point[0], lat: point[1] }
          : (area?.location ?? null),
    routeTo: "auto",
    safety: false,
    requireCompletionPhoto: true,
    price: "",
    photos: [],
    pdf: null,
    ...kept?.d,
    ...(kept && kept.property !== id ? { location: null, routeTo: "auto" } : {}),
  }));
  const priced = am && d.type === "extra_work";
  const [dirty, mark] = useState(!!kept),
    [discard, ask] = useState(false),
    [tried, check] = useState(false),
    [error, show] = useState(""),
    [progress, report] = useState(""),
    [created, sent] = useState<HubItem>();
  const [fileError, fileWarning] = useState("");
  useEffect(() => {
    if (!dirty || created) return;
    const { photos: _photos, pdf: _pdf, ...typed } = d;
    saveDraft(store, { property: id, d: typed });
  }, [d, id, dirty, created, store]);
  // Typing is kept; photos and PDFs can't be, so ask before the page goes.
  const files = dirty && !created && (d.photos.length > 0 || !!d.pdf || !store);
  useEffect(() => {
    if (!files) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [files]);
  const [clientKey] = useState(() => crypto.randomUUID()),
    [urls] = useState(() => new Map<string, string>());
  const lock = useRef(false),
    panel = useRef<HTMLDivElement>(null),
    notice = useRef<HTMLDivElement>(null),
    body = useRef<HTMLDivElement>(null);
  function focusNotice() {
    requestAnimationFrame(() => {
      body.current?.scrollTo(0, 0);
      notice.current?.querySelector<HTMLElement>("[role=alert]")?.focus({ preventScroll: true });
    });
  }
  function cancel() {
    if (lock.current) return;
    if (!dirty || created) close();
    else {
      ask(true);
      focusNotice();
    }
  }
  const trap = useFocusTrap(panel, cancel);
  function clearAssetParam() {
    if (new URLSearchParams(search).has("asset"))
      navigate("/synchub" + buildQuery(search, { asset: null }), { replace: true });
  }
  function patch(change: Partial<Draft>) {
    mark(true);
    set((old) => ({ ...old, ...change }));
  }
  const list = useHubList(id, parseQuery(search, offersNeedsMe(viewer)));
  const first = list.data?.pages[0];
  const limits = first?.community?.id === id ? first.community : undefined;
  const allowed = !!limits && first?.viewer.canCreate;
  const token = useMapConfig(!!id).data?.mapboxToken;
  const routeKey = ["synchub", "route-options", id, d.category];
  const route = useQuery({
    queryKey: routeKey,
    queryFn: ({ signal }) => getRouteOptions(id, d.category, signal),
    enabled: !!id && !!d.category && !am,
    retry: false,
    staleTime: 30000,
  });
  const options = route.data?.options,
    holders = options?.filter((o) => o.holdsCategory) ?? [];
  const selected =
    d.routeTo === "auto"
      ? holders.length === 1
        ? holders[0]
        : null
      : options?.find((o) => o.companyId === d.routeTo);
  const summary = priced
    ? "Goes for approval"
    : am
      ? "Goes to your company"
      : !options
        ? ""
        : selected
          ? "Goes to " + selected.name
          : holders.length > 1 && d.routeTo === "auto"
            ? "Pick a contractor"
            : "Waits until a contractor is chosen";
  const errors = validate(d, id, priced, !am && holders.length > 1, !!token);
  if (fileError) errors.photos = fileError;
  const bad = (k: string) => (tried && errors[k] ? "cr-bad" : "");
  const hints: Record<string, string> = {
    category: "Choose a category.",
    property: "Choose a property.",
    contractor: "Pick a contractor.",
    title: "Enter a title up to 120 characters.",
  };
  const hint = (k: string) =>
    tried && errors[k] ? <div className="cr-error">{hints[k] ?? errors[k]}</div> : null;
  const disabled = !id || !allowed || !!progress;
  // On a phone the form is three short steps. Everywhere else it is one page.
  const narrow = useNarrow();
  const [step, goTo] = useState(0);
  const here = Object.keys(errors).filter((k) => !narrow || STEPS[step].keys.includes(k));
  function move(to: number) {
    if (to > step && here.length) {
      check(true);
      focusNotice();
      return;
    }
    check(false);
    goTo(to);
    body.current?.scrollTo(0, 0);
  }
  function pickPhotos(files: File[]) {
    mark(true);
    if (files.some((f) => !f.type.startsWith("image/")) || files.length + d.photos.length > 10) {
      fileWarning("Choose up to 10 images");
      check(true);
      return;
    }
    fileWarning("");
    patch({ photos: [...d.photos, ...newPending(files)] });
  }
  async function submit() {
    if (lock.current || discard) return;
    check(true);
    if (Object.keys(errors).length) {
      const first = STEPS.findIndex((s) => s.keys.some((k) => errors[k]));
      if (first >= 0) goTo(first);
      focusNotice();
      return;
    }
    if (!allowed || (!am && (!options || route.isError))) {
      show("Check the property and contractor before sending.");
      focusNotice();
      return;
    }
    lock.current = true;
    show("");
    report("Sending…");
    try {
      const item = await send(id, d, am, clientKey, urls, report, parent?.id);
      cache.setQueryData(["synchub", "item", item.id], item);
      if (water) void checking(water, item.id).then(() => cache.invalidateQueries({ queryKey: ["water"] }));
      for (const key of [
        ["list"],
        ["needs-you"],
        ...(parent
          ? [
              ["history", parent.id],
              ["item", parent.id],
            ]
          : []),
      ])
        void cache.invalidateQueries({ queryKey: ["synchub", ...key] });
      if (area) void cache.invalidateQueries({ queryKey: ["map-work"] });
      if (d.asset)
        for (const key of [["map-work"], ["asset-work", d.asset.id]])
          void cache.invalidateQueries({ queryKey: key });
      clearDraft(store);
      sent(item);
      mark(false);
      navigate(
        "/synchub" +
          buildQuery(search, {
            filter: "open",
            finished: null,
            q: null,
            category: null,
            kind: null,
            sort: "newest",
          }),
        { replace: true },
      );
      requestAnimationFrame(() =>
        panel.current?.querySelector<HTMLElement>("[data-testid=open-created]")?.focus(),
      );
    } catch (e) {
      const choices =
        e instanceof ApiError && e.status === 400 ? (e.data as { options?: RouteOption[] })?.options : null;
      if (choices) {
        cache.setQueryData(routeKey, { options: choices });
        patch({ routeTo: "auto" });
      }
      show(errorMessage(e, "Couldn't send. Try again."));
      focusNotice();
    } finally {
      lock.current = false;
      report("");
    }
  }
  function another() {
    navigate("/synchub?new=" + d.type, { replace: true });
    reset();
  }
  return (
    <div
      className="ib-shade"
      data-testid="create-shade"
      onClick={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <div
        className="ib-panel cr"
        role="dialog"
        aria-modal="true"
        aria-label="New work order"
        data-testid="create-panel"
        ref={panel}
        tabIndex={-1}
        onKeyDown={trap}
      >
        <div className="ib-bar">
          <h2>
            {created ? "Sent" : "New work order"} · {active?.name || "All properties"}
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={!!progress}
            data-testid="close-create"
            onClick={cancel}
          >
            ×
          </button>
        </div>
        {created ? (
          <Sent item={created} open={() => close(created.id)} another={another} />
        ) : (
          <>
            {missing && <p role="alert">That map item couldn't be found.</p>}
            {parent && <div className="cr-follow">Follow-up to #{parent.number}</div>}
            {narrow && (
              <ol className="cr-steps" aria-label="Steps" data-testid="create-steps">
                {STEPS.map((s, n) => (
                  <li
                    key={s.name}
                    aria-current={n === step ? "step" : undefined}
                    className={n < step ? "done" : ""}
                  >
                    <i>{n < step ? <Icon name="tick" size={12} /> : n + 1}</i>
                    {s.name}
                  </li>
                ))}
              </ol>
            )}
            <div className="cr-body" ref={body} data-step={narrow ? step : undefined}>
              <div ref={notice}>
                {discard ? (
                  <div className="cr-alert amber" tabIndex={-1} role="alert">
                    <b>Discard this work order?</b>{" "}
                    <button
                      className="btn btn-secondary"
                      data-testid="keep-editing"
                      onClick={() => ask(false)}
                    >
                      Keep editing
                    </button>
                    <button
                      className="btn"
                      data-testid="discard"
                      onClick={() => {
                        clearDraft(store);
                        close();
                      }}
                    >
                      Discard
                    </button>
                  </div>
                ) : (
                  <>
                    {error && (
                      <div role="alert" tabIndex={-1} className="cr-alert" data-testid="send-error">
                        <b>Couldn't send.</b> {error}
                      </div>
                    )}
                    {tried && here.length > 0 && (
                      <div className="cr-alert" tabIndex={-1} role="alert" data-testid="missing-fields">
                        <b>A few things are missing</b>
                        <ul>
                          {here.map((k) => (
                            <li key={k}>{errors[k]}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
              <div inert={discard || !!progress}>
                {restored && (
                  <div className="cr-kept" data-testid="create-restored">
                    We kept what you typed. Add any photos again.{" "}
                    <button
                      type="button"
                      className="linkbtn"
                      data-testid="start-over"
                      onClick={() => {
                        clearDraft(store);
                        restore(false);
                        another();
                      }}
                    >
                      Start over
                    </button>
                  </div>
                )}
                {picker && (
                  <div className="cr-s0">
                    <Heading icon="home">Property</Heading>
                    <select
                      data-testid="create-property"
                      aria-label="Property"
                      className={bad("property")}
                      value={id}
                      onChange={(e) => {
                        setActive(e.target.value);
                        patch({ routeTo: "auto", location: null });
                      }}
                    >
                      <option disabled value="">
                        Choose a property
                      </option>
                      {communities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    {hint("property")}
                  </div>
                )}
                {id && list.isError && (
                  <button
                    className="linkbtn"
                    data-testid="retry-property"
                    onClick={() => void list.refetch()}
                  >
                    Couldn't load property. Try again
                  </button>
                )}
                {limits && !allowed && <div role="alert">You can't send work orders here</div>}
                <fieldset disabled={disabled}>
                  <div className="cr-s0">
                    <Heading icon="file">What kind of work</Heading>
                    <div className="cr-radios kinds" role="radiogroup" aria-label="Kind">
                      {KINDS.map((k, n) => (
                        <label key={k}>
                          <input
                            type="radio"
                            name="order-kind"
                            data-testid={"kind-" + k}
                            checked={d.type === k}
                            onChange={() => patch({ type: k })}
                          />
                          <i className={n ? "xw" : "sr"} aria-hidden="true">
                            <Icon name={n ? "dollar" : "tick"} size={18} />
                          </i>
                          <span>
                            <b>{KIND_LABEL[k]}</b>
                            <small>
                              {am
                                ? n
                                  ? "Price a job"
                                  : "Log covered work"
                                : n
                                  ? "Outside the contract. Needs a price and approval."
                                  : "Covered by the contract. No charge."}
                            </small>
                          </span>
                        </label>
                      ))}
                    </div>
                    <Heading icon="grid">Category *</Heading>
                    <div
                      className={"cr-radios cats " + bad("category")}
                      role="radiogroup"
                      aria-label="Category"
                    >
                      {CATEGORIES.map((c) => (
                        <label key={c}>
                          <input
                            type="radio"
                            name="order-category"
                            data-testid={"category-" + c}
                            checked={d.category === c}
                            onChange={() => patch({ category: c, routeTo: "auto" })}
                          />
                          <i className={"cat-" + c} aria-hidden="true">
                            <CategoryIcon category={c} />
                          </i>
                          <span>{CATEGORY_LABEL[c]}</span>
                        </label>
                      ))}
                    </div>
                    {hint("category")}
                    <div className={bad("contractor")}>
                      <RoutePreview
                        key={id + d.category}
                        d={d}
                        viewer={viewer}
                        options={options}
                        limit={limits?.approvalLimitCents}
                        choose={(routeTo) => patch({ routeTo })}
                        retry={route.isError ? () => void route.refetch() : undefined}
                      />
                    </div>
                    {hint("contractor")}
                  </div>
                  <div className="cr-s1">
                    <Heading icon="file">Details</Heading>
                    <label>
                      Title * <small>{d.title.length} / 120</small>
                      <input
                        className={bad("title")}
                        data-testid="order-title"
                        maxLength={120}
                        value={d.title}
                        onChange={(e) => patch({ title: e.target.value })}
                        placeholder={d.asset ? `What's wrong with ${d.asset.name}?` : "What needs doing?"}
                      />
                    </label>
                    {hint("title")}
                    <label>
                      Description <small>{d.description.length} / 2,000</small>
                      <textarea
                        className={bad("description")}
                        data-testid="order-description"
                        maxLength={2000}
                        value={d.description}
                        onChange={(e) => patch({ description: e.target.value })}
                        placeholder="Add details for the contractor (optional)"
                      />
                    </label>
                    {hint("description")}
                    {!am && (
                      <label className={"cr-safety" + (d.safety ? " on" : "")}>
                        <i aria-hidden="true">
                          <Icon name="alert" size={18} />
                        </i>
                        <input
                          type="checkbox"
                          data-testid="order-safety"
                          checked={d.safety}
                          onChange={(e) => patch({ safety: e.target.checked })}
                        />
                        <span>
                          <b>Safety issue</b>
                          <small>Someone could get hurt. It goes to the top of everyone's list.</small>
                        </span>
                      </label>
                    )}
                  </div>
                  <div className="cr-s2">
                    <Heading
                      icon="map"
                      note={token ? "A pin, a description, or both" : "Description required"}
                    >
                      Where *
                    </Heading>
                    {d.asset && (
                      <div data-testid="linked-asset">
                        On the map: {d.asset.name}{" "}
                        <button
                          type="button"
                          className="linkbtn"
                          data-testid="unlink-asset"
                          onClick={() => {
                            clearAssetParam();
                            patch({ asset: undefined, location: null, locationText: "" });
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                    {!token && d.location && (
                      <div>
                        <small>
                          {d.location.lat.toFixed(6)}, {d.location.lng.toFixed(6)}
                        </small>
                        <button
                          className="linkbtn"
                          data-testid="remove-pin"
                          onClick={() => patch({ location: null })}
                        >
                          Remove pin
                        </button>
                      </div>
                    )}
                    {id && token && (
                      <Suspense fallback={<p>Loading map…</p>}>
                        <PinPicker
                          key={id}
                          community={id}
                          token={token}
                          pin={d.location}
                          change={(location) => patch({ location })}
                        />
                      </Suspense>
                    )}
                    <label>
                      Describe the spot <small>{d.locationText.length} / 200</small>
                      <input
                        className={bad("where")}
                        data-testid="order-spot"
                        maxLength={200}
                        value={d.locationText}
                        onChange={(e) => patch({ locationText: e.target.value })}
                        placeholder="Near the clubhouse entrance"
                      />
                    </label>
                    {hint("where")}
                  </div>
                  <div className="cr-s1">
                    <Heading icon="upload" note="Optional · up to 10">
                      Photos
                    </Heading>
                    <div className={"cr-photos " + bad("photos")}>
                      {d.photos.map((p) => (
                        <Thumbnail
                          key={p.key}
                          photo={p}
                          done={urls.has(p.key)}
                          busy={!!progress}
                          remove={() => {
                            fileWarning("");
                            patch({ photos: d.photos.filter((f) => f !== p) });
                          }}
                        />
                      ))}
                      {d.photos.length < 10 && (
                        <label className="cr-add">
                          + Add photos
                          <input
                            data-testid="order-photos"
                            type="file"
                            multiple
                            accept="image/*"
                            onChange={(e) => {
                              pickPhotos(Array.from(e.target.files ?? []));
                              e.target.value = "";
                            }}
                          />
                        </label>
                      )}
                    </div>
                    {hint("photos")}
                    {fileError && (
                      <button
                        className="linkbtn"
                        data-testid="clear-photo-error"
                        onClick={() => fileWarning("")}
                      >
                        Keep current photos
                      </button>
                    )}
                  </div>
                  <div className="cr-s2">
                    <label className="cr-check">
                      <input
                        type="checkbox"
                        data-testid="require-completion"
                        checked={d.requireCompletionPhoto}
                        onChange={(e) => patch({ requireCompletionPhoto: e.target.checked })}
                      />
                      Require a photo when it's completed
                    </label>
                    {priced && (
                      <>
                        <Heading icon="dollar">Price *</Heading>
                        <label>
                          Job total
                          <input
                            data-testid="order-price"
                            inputMode="decimal"
                            className={bad("price")}
                            placeholder="$0.00"
                            value={d.price}
                            onChange={(e) => patch({ price: e.target.value })}
                            onBlur={() => {
                              const n = cents(d.price);
                              if (n && Number.isFinite(n))
                                patch({
                                  price: (n / 100).toLocaleString("en-US", {
                                    style: "currency",
                                    currency: "USD",
                                  }),
                                });
                            }}
                          />
                        </label>
                        {hint("price")}
                        <label>
                          Quote or invoice PDF <small>Optional · up to 20 MB</small>
                        </label>
                        <div className={bad("pdf")}>
                          {d.pdf ? (
                            <div className="cr-file">
                              {d.pdf.file.name} ·{" "}
                              {(d.pdf.file.size / 1024).toLocaleString("en-US", { maximumFractionDigits: 1 })}{" "}
                              KB{" "}
                              <button
                                aria-label="Remove PDF"
                                data-testid="remove-pdf"
                                onClick={() => patch({ pdf: null })}
                              >
                                ×
                              </button>
                            </div>
                          ) : (
                            <label className="cr-add">
                              + Attach PDF
                              <input
                                type="file"
                                accept="application/pdf"
                                data-testid="order-pdf"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) patch({ pdf: newPending([f])[0] });
                                }}
                              />
                            </label>
                          )}
                        </div>
                        {hint("pdf")}
                      </>
                    )}
                  </div>
                </fieldset>
              </div>
            </div>
            <footer>
              <span role="status">{progress || summary}</span>
              {narrow && step > 0 ? (
                <button
                  className="btn btn-secondary"
                  data-testid="create-back"
                  disabled={!!progress || discard}
                  onClick={() => move(step - 1)}
                >
                  Back
                </button>
              ) : (
                <button
                  className="btn btn-secondary"
                  data-testid="cancel-create"
                  disabled={!!progress || discard}
                  onClick={cancel}
                >
                  Cancel
                </button>
              )}
              {narrow && step < STEPS.length - 1 ? (
                <button
                  className="btn btn-primary"
                  data-testid="create-next"
                  disabled={disabled || discard}
                  onClick={() => move(step + 1)}
                >
                  Next
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  data-testid="send-order"
                  disabled={!!progress || discard}
                  onClick={submit}
                >
                  {error ? "Try again" : priced ? "Send for approval" : "Send"}
                </button>
              )}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
const STEPS = [
  { name: "What", keys: ["property", "category", "contractor"] },
  { name: "Details", keys: ["title", "description", "photos"] },
  { name: "Where", keys: ["where", "price", "pdf"] },
];
function useNarrow() {
  const query = "(max-width: 599px)";
  const [narrow, set] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => set(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return narrow;
}
function Sent({ item, open, another }: { item: HubItem; open: () => void; another: () => void }) {
  const row: HubRow = {
    ...item,
    needsMe: { needs: item.needsMe.needs, reason: item.needsMe.reason ?? null },
    unread: 0,
    updatedAt: item.createdAt,
    photoCount: item.photos.length,
    locationText: item.location.text,
    reopened: false,
  };
  return (
    <div className="cr-sent" data-testid="order-sent">
      <Icon name="tick" size={34} />
      <h2>#{item.number} is in</h2>
      <p>{nextStep(item).title}</p>
      <Row row={row} onOpen={open} />
      <button className="btn btn-primary" data-testid="open-created" onClick={open}>
        Open #{item.number}
      </button>{" "}
      <button className="btn btn-secondary" data-testid="send-another" onClick={another}>
        Send another
      </button>
    </div>
  );
}
