import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { getSchedule, scheduleKey, type ScheduleService } from "../schedule/api";
import type { Common } from "../pages/Map";
import { snowTotals, bounds, coords, type Item, type Work, type XY } from "./data";
import type { useData } from "./state";
import { motion as m } from "./motion";
import { coverage, move, road } from "./engine";
import { route, usePlayer } from "./player";
import { treeGroups } from "./trees";
import { calendar, jobs, yearSchedules } from "./year";
import { ordered } from "./views/Snow";
import { serviceState } from "./views/Services";
export function useViews(common: Common, source: ReturnType<typeof useData>, id: string, user: string) {
  const { map, simple, left } = common,
    { data, scene, work } = source;
  const [view, setView] = useState("Overview"),
    [by, setBy] = useState("Kind"),
    [filter, setFilter] = useState(""),
    [step, setStep] = useState<Item>(),
    [truck, setTruck] = useState<XY>(),
    [service, setService] = useState<string>(),
    [month, setMonth] = useState(12),
    [year, setYear] = useState(() => calendar().first);
  const [ending, end] = useState(false);
  const { playing, play, stop } = usePlayer(simple);
  const enabled = !!data?.can.seeSchedule;
  const schedule = useQuery({
    queryKey: scheduleKey(id),
    queryFn: ({ signal }) => getSchedule(id, signal),
    enabled,
    retry: false,
    staleTime: 0,
  });
  const contracts = enabled ? schedule.data?.contracts || [] : [];
  const active = contracts.flatMap((c) => c.services).find((s) => s.id === service);
  const today = useMemo(() => calendar(), []),
    limit = year === today.year ? today.month : 12;
  const previous = useQuery({
    queryKey: ["map-work", user, id, today.first],
    queryFn: ({ signal }) =>
      api<{ done: Work[] }>(`/api/synchub/communities/${encodeURIComponent(id)}/map?year=${today.first}`, {
        signal,
      }),
    enabled:
      enabled && view === "Work" && today.first !== today.year && !!work.data && !work.data.crewFeaturesOff,
  });
  const historical = useQuery({
    queryKey: ["map-visits", user, id, year, limit],
    queryFn: ({ signal }) =>
      yearSchedules(year, limit, async (day) => {
        const snapshot = await api<{ contracts: typeof contracts }>(
          `/api/communities/${encodeURIComponent(id)}/schedule?on=${day}`,
          { signal },
        );
        return snapshot.contracts.map(({ rates: _, ...contract }) => contract);
      }),
    retry: false,
    staleTime: 60000,
    enabled: enabled && view === "Work" && !!work.data && !work.data.crewFeaturesOff,
  });
  const records = useMemo(() => {
    if (!enabled || view !== "Work") return [];
    const visits = new Map((historical.data || []).map((c) => [c.id, c]));
    for (const c of contracts) visits.set(c.id, c);
    return jobs(year, (year === today.year ? work.data : previous.data)?.done || [], [
      ...visits.values(),
    ]).filter((r) => r.month < limit);
  }, [enabled, view, year, work.data, previous.data, historical.data, contracts, today, limit]);
  const slider = view === "Work" && !!records.length && !work.data?.crewFeaturesOff;
  const items = data?.items || [],
    snow = useMemo(() => data?.items.filter((i) => i.layerKey === "snow") || [], [data]),
    list = useMemo(() => ordered(snow), [snow]);
  const trees = useMemo(() => treeGroups(data?.items || [], by), [data, by]);
  const totals = useMemo(
    () =>
      data && scene
        ? snowTotals(data, scene)
        : new Map<string, { area: number; count: number; unlinked: number }>(),
    [data, scene],
  );
  const views = ["Overview"];
  if (items.some((i) => i.layerKey === "irrigation")) views.push("Water");
  if (trees.rows.length) views.push("Trees");
  if (snow.length || totals.size) views.push("Snow");
  if (work.data) views.push("Work");
  if (contracts.some((c) => c.services.length)) views.push("Services");
  const canPlay =
    !!map &&
    !!list.length &&
    list.every((i) => /Polygon|LineString/.test(scene?.geometry.get(i.id)?.type || ""));
  const whole = (ms: number) => {
    if (map && scene)
      move(
        map,
        scene.extent.length
          ? scene.extent
          : work.data?.open.flatMap((i) => (i.lat != null && i.lng != null ? [[i.lng, i.lat] as XY] : [])) ||
              [],
        ms,
        left,
        false,
        simple,
        m.max,
        true,
        false,
        view === "Work",
      );
  };
  function pause() {
    if (playing) map?.stop();
    stop();
  }
  function cancel() {
    pause();
    setMonth(12);
    setService(undefined);
  }
  function reset(next: string) {
    cancel();
    setView(next);
    setFilter("");
    setBy("Kind");
  }
  function water(steps: Item[]) {
    whole(m.play);
    play(
      async (wait) => {
        for (const i of steps) {
          setStep(i);
          await wait(m.step);
        }
      },
      () => setStep(undefined),
    );
  }
  function yearPlay() {
    whole(m.play);
    play(
      async (wait) => {
        for (let i = 0; i < limit; i++) {
          setMonth(i);
          await wait(m.year[0]);
        }
        setMonth(12);
      },
      () => {},
    );
  }
  function snowPlay() {
    if (!scene || !map || !canPlay) return;
    whole(m.play);
    play(
      async (wait) => {
        if (!simple) await wait(m.play);
        const finished: XY[][] = [];
        for (const [n, i] of list.entries()) {
          setStep(i);
          const g = scene.geometry.get(i.id)!;
          if (g.type === "LineString" || g.type === "MultiLineString") {
            const parts = (g.type === "LineString" ? [g.coordinates] : g.coordinates) as XY[][];
            const path = route(parts);
            await wait(path.ms, (t) => {
              const progress = path.at(t);
              road(map, [...finished, ...progress.parts]);
              setTruck(progress.point);
            });
            finished.push(...parts);
          } else {
            const p = bounds(coords(g)).center;
            move(map, [p], m.truck[10], left, false, simple, m.truck[9]);
            setTruck(p);
            await wait((simple ? 0 : m.truck[10]) + m.truck[11]);
            if (list[n + 1] && scene.geometry.get(list[n + 1].id)?.type.endsWith("LineString")) {
              whole(m.play);
              if (!simple) await wait(m.play);
            }
          }
        }
        end(true);
        setStep(undefined);
        setTruck(undefined);
        whole(m.truck[10]);
        await wait(m.truck[10]);
      },
      () => {
        end(false);
        setStep(undefined);
        setTruck(undefined);
        if (map.getStyle()?.layers) road(map, []);
      },
    );
  }
  function choose(s: ScheduleService) {
    setService(s.id);
    const ps = items
      .filter((i) => s.covers?.includes(i.type))
      .flatMap((i) => {
        const g = scene?.geometry.get(i.id);
        return g ? coords(g) : [];
      });
    if (map && ps.length) move(map, ps, m.pick, left, false, simple, m.point);
  }
  const colorMap = new Map<string, string>();
  if (view === "Services" && active)
    for (const i of items)
      if (active.covers?.includes(i.type)) colorMap.set(i.id, m.states[serviceState(active)]);
  if (view === "Work" && slider && month < 12)
    for (const r of records)
      if (r.month === month && r.covers?.length)
        for (const i of items)
          if (r.covers.includes(i.type) && scene?.geometry.get(i.id)?.type.endsWith("Polygon"))
            colorMap.set(i.id, m.states.Done);
  if (view === "Snow" && step && scene?.geometry.get(step.id)?.type.endsWith("Polygon"))
    colorMap.set(step.id, "#fff");
  const signature = JSON.stringify([...colorMap]);
  useEffect(() => {
    if (map && scene) coverage(map, scene, colorMap);
  }, [map, scene, signature]);
  useEffect(() => {
    if (!slider && month !== 12) cancel();
  }, [slider]);
  return {
    totals,
    view,
    views,
    reset,
    playing,
    cancel,
    pause,
    step,
    water,
    trees,
    by,
    setBy,
    filter,
    setFilter,
    snow,
    canPlay,
    snowPlay,
    truck,
    index: step
      ? list.findIndex((i) => i.id === step.id)
      : playing && view === "Snow" && ending
        ? list.length
        : -1,
    contracts,
    active,
    choose,
    records,
    year,
    setYear,
    month,
    setMonth,
    slider,
    yearPlay,
    limit,
    years: enabled && today.first !== today.year ? [today.first, today.year] : [],
    schedule,
    previous,
    historical,
  };
}
