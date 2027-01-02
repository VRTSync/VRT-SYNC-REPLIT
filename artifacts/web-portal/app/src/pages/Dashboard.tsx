import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { ApiError } from "../api";
import { useCommunity } from "../community";
import { plusActionsFor } from "../nav";
import { isHoa, isStaff, useMe } from "../session";
import { Icon } from "../shell/icons";
import { storageGet, storageSet } from "../storage";
import { PageBand } from "../ui/PageBand";
import { PageLabel } from "../ui/PageLabel";
import { Section } from "../ui/Section";
import { StatStrip, type StatStripItem } from "../ui/StatStrip";
import { Tag } from "../ui/Tag";
import { ActivityCard } from "../dashboard/ActivityCard";
import { ComingUpCard } from "../dashboard/ComingUpCard";
import { dashboardHeader } from "../dashboard/header";
import {
  dashboardLayerKey,
  fullMapHref,
  getVisibleLayers,
  isLayerGroup,
  layerCount,
  mapGroup,
  LAYER_BY_KEY,
  resolveStartingLayer,
} from "../dashboard/layers";
import { OpenWork } from "../dashboard/OpenWork";
import { NeedsCard, StaffNeedsCard } from "../dashboard/NeedsCard";
import { WaterCard, WaterWatch } from "../dashboard/WaterCard";
import { PropertiesCard } from "../dashboard/PropertiesCard";
import { TileGrid } from "../dashboard/TileGrid";
import type { DashboardStripItem, LayerGroup } from "../dashboard/types";
import {
  useDashboard,
  useDashboardProperties,
  useMapConfig,
  usePropertyMapLayers,
} from "../dashboard/useDashboard";

const DashboardMap = lazy(() => import("../dashboard/DashboardMap"));

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

function DashboardSkeleton() {
  return (
    <div
      className="vrt-dash-skel"
      aria-busy="true"
      aria-label="Loading dashboard"
      data-testid="state-dashboard-loading"
    >
      <div className="vrt-dash-skel-band">
        <div className="vrt-skel vrt-dash-skel-icon" />
        <div className="vrt-dash-skel-lines">
          <div className="vrt-skel" style={{ width: 140, height: 12 }} />
          <div className="vrt-skel" style={{ width: 240, height: 22 }} />
          <div className="vrt-skel" style={{ width: 180, height: 14 }} />
        </div>
      </div>
      <div className="vrt-dash-hero">
        <div className="vrt-dash-map-col">
          <div className="vrt-dash-skel-card vrt-dash-skel-map" />
        </div>
        <div className="vrt-dash-needs">
          <div className="vrt-dash-skel-card">
            <div className="vrt-skel" style={{ width: "45%", height: 14 }} />
            <div className="vrt-skel" style={{ width: "90%", height: 52 }} />
            <div className="vrt-skel" style={{ width: "85%", height: 52 }} />
            <div className="vrt-skel" style={{ width: "75%", height: 52 }} />
          </div>
        </div>
        <div className="vrt-dash-coming">
          <div className="vrt-dash-skel-card">
            <div className="vrt-skel" style={{ width: "40%", height: 14 }} />
            <div className="vrt-skel" style={{ width: "92%", height: 34 }} />
            <div className="vrt-skel" style={{ width: "80%", height: 34 }} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [, setLocation] = useLocation();
  const me = useMe();
  const { activeId, active, communities, ready: communitiesReady, setActive, persistFor } = useCommunity();

  const user = me.data?.user ?? null;
  const userId = user?.id ?? null;
  const role = user?.role ?? "";
  const staff = isStaff(role);
  const hoa = isHoa(role);

  const isOverview = !activeId;

  const dashQuery = useDashboard(userId, activeId, communitiesReady);
  const propsQuery = useDashboardProperties(userId, communitiesReady);
  const mapConfigQuery = useMapConfig(communitiesReady);
  const layersQuery = usePropertyMapLayers(activeId, communitiesReady && !isOverview);

  const properties = propsQuery.data?.properties ?? [];
  const activeProperty = useMemo(
    () => (activeId ? (properties.find((p) => p.id === activeId) ?? null) : null),
    [activeId, properties],
  );

  const mapLayers = layersQuery.data ?? [];
  const enabledLayerKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const l of mapLayers) {
      if (l.isEnabled && isLayerGroup(l.layerKey)) keys.add(mapGroup(l));
    }
    return keys;
  }, [mapLayers]);

  const { layers: visibleLayers, allHidden } = useMemo(
    () => getVisibleLayers(activeProperty?.views, enabledLayerKeys),
    [activeProperty?.views, enabledLayerKeys],
  );

  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [selectedLayer, setSelectedLayer] = useState<LayerGroup | null>(null);

  useEffect(() => {
    if (isOverview || !userId) {
      setSelectedLayer(null);
      return;
    }
    const stored = storageGet(dashboardLayerKey(userId));
    const next = resolveStartingLayer({
      visible: visibleLayers,
      storedLayer: stored,
      preference: dashQuery.data?.layerPreference,
    });
    setSelectedLayer((prev) => {
      if (prev && visibleLayers.some((l) => l.key === prev) && !dashQuery.data?.layerPreference) {
        return prev;
      }
      return next;
    });
  }, [isOverview, userId, activeId, visibleLayers, dashQuery.data?.layerPreference]);

  const handleSelectLayer = (layerKey: LayerGroup) => {
    setSelectedLayer(layerKey);
    if (userId) {
      storageSet(dashboardLayerKey(userId), layerKey);
    }
  };

  const handleSelectProperty = (id: string) => {
    setActive(id);
  };

  const navigateHref = (href: string | null) => {
    if (!href) return;
    if (href.startsWith("/web/")) {
      if (activeId) persistFor(activeId);
      window.location.assign(href);
      return;
    }
    setLocation(href);
  };

  if (!communitiesReady || !user || (dashQuery.isPending && propsQuery.isPending)) {
    return (
      <section className="vrt-page vrt-dash">
        <DashboardSkeleton />
      </section>
    );
  }

  const dashData = dashQuery.data ?? null;
  const dashError = dashQuery.error ?? null;
  const isForbidden = dashError instanceof ApiError && dashError.status === 403;

  const fallbackScope = activeId
    ? {
        kind: "property" as const,
        communityId: activeId,
        name: active?.name ?? activeProperty?.name ?? "Property",
      }
    : { kind: "all" as const };
  const scope = dashData?.scope ?? fallbackScope;
  const person = dashData?.person ?? {
    name: user.displayName || user.username,
    role,
    company: user.companyName ?? null,
    assignedCount: communities.length,
  };

  const header = dashboardHeader({
    role,
    scope,
    person,
    propertyCount: communities.length,
  });

  const primaryPlus = !staff && !header.readOnly ? (plusActionsFor(role)[0] ?? null) : null;
  const showAllPropsBtn = !hoa && communities.length > 1 && !isOverview;

  const bandActions =
    showAllPropsBtn || primaryPlus || header.readOnly ? (
      <>
        {showAllPropsBtn && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setActive(null)}
            data-testid="button-all-properties"
          >
            ← All properties
          </button>
        )}
        {header.readOnly ? (
          <span className="vrt-band-readonly" data-testid="badge-read-only">
            <Icon name="file" size={14} />
            <span>Read-only access</span>
          </span>
        ) : (
          primaryPlus && (
            <Link
              href={primaryPlus.href}
              className="btn btn-primary"
              onClick={() => {
                if (activeId) persistFor(activeId);
              }}
              data-testid="button-band-primary"
            >
              <Icon name="plus" size={16} /> New work order
            </Link>
          )
        )}
      </>
    ) : undefined;

  const totalAssetsMapped = properties.reduce((sum, p) => sum + p.assetCount, 0);
  const mapTitle = isOverview ? (staff ? "All properties" : "Map of your properties") : "Property map";
  const mapSub = isOverview
    ? `${plural(properties.length, "property", "properties")} · ${plural(totalAssetsMapped, "asset", "assets")} mapped`
    : null;

  const mapHref = fullMapHref(role, isOverview ? null : activeId, selectedLayer);
  const selectedLayerLabel = selectedLayer ? LAYER_BY_KEY[selectedLayer].label : null;
  const fullMapLabel =
    !isOverview && selectedLayerLabel ? `Open full map · ${selectedLayerLabel}` : "Open full map";

  const rawStripItems: DashboardStripItem[] = (() => {
    if (!dashData) return [];
    if (Array.isArray(dashData.strip)) return dashData.strip;
    if (selectedLayer && dashData.strip[selectedLayer]) return dashData.strip[selectedLayer];
    return [];
  })();

  const statStripItems: StatStripItem[] = rawStripItems.map((item) => ({
    value: item.value,
    label: item.label,
    tone: item.tone,
    testId: `strip-${item.key}`,
    onClick: item.href ? () => navigateHref(item.href) : undefined,
  }));

  const propertyHasNoMapData =
    !isOverview &&
    !propsQuery.isPending &&
    (activeProperty?.center === null || (!layersQuery.isPending && allHidden));

  const mapCard = (
    <Section
      title={mapTitle}
      icon="map"
      tone="teal"
      className="vrt-dash-map-sec"
      headingId="dash-map-heading"
      data-testid="section-map"
      action={
        <a
          href={mapHref}
          className="vrt-sec-action"
          onClick={() => {
            if (!isOverview && activeId) persistFor(activeId);
          }}
          data-testid="link-open-full-map"
        >
          {fullMapLabel}
        </a>
      }
    >
      {mapSub && (
        <div className="vrt-map-subline" data-testid="text-map-subline">
          {mapSub}
        </div>
      )}

      {!isOverview && visibleLayers.length > 0 && (
        <div className="vrt-vbar" role="tablist" aria-label="Map layers" data-testid="map-layer-tabs">
          {visibleLayers.map((layer) => {
            const count = layerCount(activeProperty?.views, layer.key);
            const activeTab = selectedLayer === layer.key;
            return (
              <button
                key={layer.key}
                type="button"
                role="tab"
                aria-selected={activeTab}
                className={"vrt-vb" + (activeTab ? " is-selected" : "")}
                style={{ "--layer-color": layer.color } as React.CSSProperties}
                onClick={() => handleSelectLayer(layer.key)}
                data-testid={`button-layer-${layer.key}`}
              >
                <span className="vrt-vb-top">
                  <span className="vrt-vb-dot" aria-hidden="true" />
                  <span className="vrt-vb-label">{layer.label}</span>
                </span>
                <span className="vrt-vb-sub">{plural(count, "mapped item", "mapped items")}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="vrt-map-frame">
        {propertyHasNoMapData ? (
          <div className="vrt-map-empty" data-testid="state-map-empty">
            <p className="vrt-map-empty-title">
              Nothing is mapped at {scope.kind === "property" ? scope.name : "this property"} yet.
            </p>
            {staff && activeId && (
              <a
                href={`/app/communities/${encodeURIComponent(activeId)}`}
                className="btn btn-secondary btn-sm"
                data-testid="link-empty-open-community"
              >
                Open community
              </a>
            )}
          </div>
        ) : mapConfigQuery.isPending || propsQuery.isPending ? (
          <div className="vrt-map-skeleton" aria-busy="true" />
        ) : (
          <Suspense fallback={<div className="vrt-map-skeleton" aria-busy="true" />}>
            <DashboardMap
              mode={isOverview ? "overview" : "property"}
              userId={user.id}
              role={role}
              mapboxToken={mapConfigQuery.data?.mapboxToken ?? ""}
              properties={properties}
              activeProperty={activeProperty}
              selectedLayer={selectedLayer}
              mapLayers={mapLayers}
              onSelectProperty={handleSelectProperty}
            />
          </Suspense>
        )}
      </div>

      {!isOverview && selectedLayerLabel && statStripItems.length > 0 && (
        <div className="vrt-map-subline" data-testid="text-strip-layer">Contract services: {selectedLayerLabel}</div>
      )}
      {statStripItems.length > 0 && (
        <StatStrip items={statStripItems} className="vrt-map-strip" data-testid="dashboard-stat-strip" />
      )}
    </Section>
  );

  const retry = () => {
    void dashQuery.refetch();
    void propsQuery.refetch();
  };
  const board = role === "hoa_member";
  const seesWater = role === "property_manager" || hoa;
  const openWork =
    activeId && !staff && role !== "contractor" ? (
      <OpenWork
        key={activeId}
        id={activeId}
        userId={user.id}
        board={board}
        work={propsQuery.isError ? null : activeProperty?.work}
        unavailable={!!dashData?.workUnavailable}
        retry={retry}
      />
    ) : null;
  const shared = { role, activeId, onSelectProperty: handleSelectProperty, onPersistFor: persistFor };
  const side = (
    <>
      {staff ? (
        <StaffNeedsCard {...shared} items={dashData?.needs ?? []} />
      ) : board ? (
        openWork
      ) : dashData ? (
        <NeedsCard expanded={expanded} setExpanded={setExpanded} {...shared} data={dashData} retry={retry} />
      ) : (
        <div className="vrt-dash-needs vrt-dash-skel-card" role="status">
          Loading work…
        </div>
      )}
      <ComingUpCard {...shared} items={dashData?.comingUp ?? []} />
      {seesWater && (activeId ? <WaterCard key={activeId} id={activeId} /> : <WaterWatch select={handleSelectProperty} />)}
    </>
  );
  return (
    <section className={"vrt-page vrt-dash" + (staff ? "" : " d-customer")} aria-label="Dashboard">
      <PageBand
        icon={header.icon}
        kicker={header.kicker}
        title={header.title}
        tag={header.tag}
        person={header.person}
        sub={header.subTag ? <Tag>{header.subTag}</Tag> : header.sub}
        actions={bandActions}
        data-testid="dashboard-band"
      />

      <PageLabel data-testid="dashboard-scope-label">
        {scope.kind === "property" ? `Today at ${scope.name}` : "Across your properties"}
      </PageLabel>

      {dashError ? (
        <div className="vrt-dash-error-layout">
          <Section title="Dashboard unavailable" icon="alert" tone="red" data-testid="state-dashboard-error">
            <div className="vrt-dash-error-body">
              <p className="vrt-dash-error-copy">The dashboard could not load.</p>
              {!isForbidden && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void dashQuery.refetch()}
                  data-testid="button-retry-dashboard"
                >
                  Retry
                </button>
              )}
            </div>
          </Section>
          {propsQuery.isSuccess && <div className="vrt-dash-map-col">{mapCard}</div>}
        </div>
      ) : (
        <div className="vrt-dash-hero">
          <div className="vrt-dash-map-col">{mapCard}</div>
          {staff ? side : <div className="d-side">{side}</div>}
        </div>
      )}

      {!board && openWork}
      {isOverview && properties.length > 0 && (
        <PropertiesCard
          token={mapConfigQuery.data?.mapboxToken ?? ""}
          role={role}
          properties={properties}
          onSelectProperty={handleSelectProperty}
        />
      )}

      <TileGrid role={role} />

      {!dashError && dashData && (
        <ActivityCard
          groups={dashData.activityGroups ?? []}
          single={!isOverview}
          today={dashData.today}
          select={handleSelectProperty}
        />
      )}
    </section>
  );
}
