import { groupOf } from "@workspace/layer-colors";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { roleLabel } from "@workspace/roles";
import { api } from "../../api";
import { useMe } from "../../session";
import { SupportCard } from "../../support/Queue";
import { Section } from "../../ui/Section";
import { Icon } from "../../shell/icons";
import { Issue } from "../../pages/StaffHome";
import { Progress } from "../Common";
import { setupUrl } from "../model";
import { lazy, Suspense } from "react";
import {
  useMapConfig,
  usePropertyMapLayers,
} from "../../dashboard/useDashboard";
import { LAYER_DEFS, located, selectedMapLayers } from "../../dashboard/layers";
import type {
  DashboardProperty,
  LayerGroup,
  MapLayerMeta,
} from "../../dashboard/types";
import {
  Load,
  legacy,
  day,
  today,
  TabBoundary,
  type Community,
} from "./shared";

const DashboardMap = lazy(() => import("../../dashboard/DashboardMap"));
const noProperties: DashboardProperty[] = [];
type Asset = {
  latitude: number | null;
  longitude: number | null;
  assetType: string;
  label: string;
  mapLayerId: string | null;
  featureRef: string | null;
};
async function standaloneAssets(id: string, signal: AbortSignal) {
  const [assets, types] = await Promise.all([
    api<Asset[]>(`/api/communities/${encodeURIComponent(id)}/assets`, {
      signal,
    }),
    api<{ key: string; layerKey: string; subLayerKey: string }[]>("/api/asset-types?all=true", {
      signal,
    }),
  ]);
  const keys = new Map(types.map((t) => [t.key, groupOf(t.layerKey, t.subLayerKey).key]));
  const layers: MapLayerMeta[] = [];
  for (const { key, label, color } of LAYER_DEFS) {
    const features = assets.flatMap((a) => {
      if (
        (a.mapLayerId && a.featureRef) ||
        keys.get(a.assetType) !== key ||
        a.latitude == null ||
        a.longitude == null ||
        Math.abs(a.latitude) > 90 ||
        Math.abs(a.longitude) > 180
      )
        return [];
      return [
        {
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [a.longitude, a.latitude],
          },
          properties: { label: a.label },
        },
      ];
    });
    if (features.length)
      layers.push({
        id: "assets-" + key,
        communityId: id,
        layerKey: key,
        subLayerKey: key,
        displayName: label,
        color,
        strokeColor: null,
        strokeWeight: null,
        fillOpacity: null,
        isEnabled: true,
        inline: { type: "FeatureCollection", features },
      });
  }
  return layers;
}
export function CommunityMap({
  row,
  large = false,
}: {
  row: Community;
  large?: boolean;
}) {
  const user = useMe().data!.user,
    config = useMapConfig(true),
    layers = usePropertyMapLayers(row.id, true);
  const assets = useQuery({
    queryKey: ["staff", "standalone", row.id],
    queryFn: ({ signal }) => standaloneAssets(row.id, signal),
    enabled: row.mappedItems > 0,
    retry: false,
  });
  const [active, toggle] = useState<LayerGroup[]>(() =>
      LAYER_DEFS.map((l) => l.key),
    ),
    [orders, show] = useState(true);
  const pins = row.workOrderPins.filter(located),
    missing = row.workOrderPins.length - pins.length;
  const property = useMemo(() => {
    let bounds = row.bounds;
    for (const { latitude: y, longitude: x } of row.workOrderPins.filter(
      located,
    ))
      bounds = bounds
        ? [
            [Math.min(bounds[0][0], y), Math.min(bounds[0][1], x)],
            [Math.max(bounds[1][0], y), Math.max(bounds[1][1], x)],
          ]
        : [
            [y, x],
            [y, x],
          ];
    const single =
      bounds && bounds[0][0] === bounds[1][0] && bounds[0][1] === bounds[1][1];
    return {
      id: row.id,
      center: single ? bounds![0] : null,
      bounds: single ? null : bounds,
    };
  }, [row]);
  const all = useMemo(
    () => [...(layers.data ?? []), ...(assets.data ?? [])],
    [layers.data, assets.data],
  );
  // Everyone knows the first four groups. The others show once something is mapped in them.
  const groups = LAYER_DEFS.filter(
    ({ key }, i) => i < 4 || selectedMapLayers(all, key).length,
  );
  const empty =
    !all.some((l) => l.isEnabled) && !pins.length && !row.mappedItems;
  return (
    <>
      {large && (
        <div className="cv-actions">
          <a data-testid="open-full-map" href={`/app/map?community=${encodeURIComponent(row.id)}`}>
            Open the full map
          </a>
          <a data-testid="manage-layers" href={legacy(row.id, "layers")}>
            Manage layers
          </a>
          <a data-testid="manage-assets" href={legacy(row.id, "assets")}>
            Manage assets
          </a>
          <span>{row.mappedItems} mapped items</span>
        </div>
      )}
      {layers.isError || layers.isPending ? (
        <Load error={layers.isError} retry={layers.refetch} />
      ) : empty ? (
        <p>
          Nothing is mapped yet.{" "}
          <a data-testid="start-map" href={legacy(row.id, "layers")}>
            Start the map
          </a>
        </p>
      ) : (
        <>
          <div className="cv-actions cv-toggles">
            {groups.map(({ key, label, color }) => (
              <button
                key={key}
                data-testid={"layer-" + key}
                aria-pressed={active.includes(key)}
                onClick={() =>
                  toggle((a) =>
                    a.includes(key) ? a.filter((k) => k !== key) : [...a, key],
                  )
                }
              >
                <i style={{ background: color }} />
                {label}
              </button>
            ))}
            <button
              data-testid="layer-work"
              aria-pressed={orders}
              onClick={() => show(!orders)}
            >
              Open work orders
            </button>
          </div>
          {assets.isError && <Load error retry={assets.refetch} />}
          {config.isPending || !config.data?.mapboxToken ? (
            <Load error={!config.isPending} retry={config.refetch} />
          ) : (
            <div className={"cv-map" + (large ? " large" : "")}>
              <Suspense fallback={<p role="status">Loading map…</p>}>
                <DashboardMap
                  role={user.role}
                  userId={user.id}
                  mode="property"
                  selectedLayer={null}
                  selectedLayers={active}
                  workPins={orders ? row.workOrderPins : undefined}
                  mapLayers={all}
                  properties={noProperties}
                  activeProperty={property}
                  mapboxToken={config.data.mapboxToken}
                  onSelectProperty={() => {}}
                />
              </Suspense>
            </div>
          )}
        </>
      )}
      {missing > 0 && (
        <p>
          {missing} work {missing === 1 ? "order has" : "orders have"} no
          location.
        </p>
      )}
    </>
  );
}
export function Overview({
  row,
  select,
}: {
  row: Community;
  select: (id: string) => void;
}) {
  const s = row.inSystem,
    end = s.nextContractEnd,
    days = end ? (Date.parse(end) - Date.parse(today())) / 86400000 : 0;
  const tiles = [
    [
      "layers",
      row.mappedItems,
      "mapped items",
      s.missingDetails ? `${s.missingDetails} missing details` : "",
      "map",
    ],
    [
      "file",
      row.openWorkOrders,
      "open work orders",
      s.safety ? `${s.safety} safety item${s.safety === 1 ? "" : "s"}` : "",
      "work",
    ],
    [
      "calendar",
      `${row.servicesDone} of ${row.servicesCounted}`,
      "services done",
      s.services.overdue ? `${s.services.overdue} overdue` : "",
      "schedule",
    ],
    ["users", row.people, "people", "", "people"],
    [
      "calendar",
      end ? day(end) : "—",
      "contract ends",
      end ? (days ? `In ${days} day${days === 1 ? "" : "s"}` : "Today") : "",
      "schedule",
    ],
    ["dollar", s.invoicesThisYear, "invoices this year", "", "invoices"],
  ] as const;
  return (
    <div className="cv-grid">
      <div>
        <Section
          title="Map"
          icon="map"
          action={
            <button
              className="vrt-sec-action vrt-sec-action--btn"
              data-testid="bigger-map"
              onClick={() => select("map")}
            >
              Bigger map
            </button>
          }
        >
          <TabBoundary>
            <CommunityMap row={row} />
          </TabBoundary>
        </Section>
        <Section title="In the system" icon="database" tone="navy">
          <div className="cv-tiles">
            {tiles.map(([icon, value, label, hint, target], i) => (
              <button
                key={label}
                data-testid={"tile-" + i}
                onClick={() => select(target)}
              >
                <Icon name={icon} />
                <b>{value}</b>
                {label}
                <small>{hint}</small>
              </button>
            ))}
          </div>
        </Section>
      </div>
      <div>
        {row.stage === "setup" && (
          <Section title="Onboarding" icon="building">
            <Progress n={row.stepsDone} />
            <p>{row.why}</p>
            <a
              className="btn btn-primary"
              data-testid="continue-setup"
              href={"/app" + setupUrl(row.id)}
            >
              Continue onboarding
            </a>
          </Section>
        )}
        <Section
          title="Needs attention"
          icon="alert"
          count={row.problems.length}
          tone={row.problems.length ? "red" : "teal"}
        >
          {row.problems.length
            ? row.problems.map((p, index) => (
                <Issue key={index} p={p} index={index} id={row.id} />
              ))
            : "Nothing right now."}
        </Section>
        <SupportCard communityId={row.id}/>
        <Section
          title="Main contacts"
          icon="users"
          tone="navy"
          action={
            <button
              className="vrt-sec-action vrt-sec-action--btn"
              data-testid="all-people"
              onClick={() => select("people")}
            >
              All people
            </button>
          }
        >
          {row.mainContacts.length
            ? row.mainContacts.map((p) => (
                <p key={p.id}>
                  <strong>{p.displayName}</strong> · {roleLabel(p.role)}
                  <br />
                  {p.username}
                </p>
              ))
            : "Nobody added yet."}
        </Section>
      </div>
    </div>
  );
}
