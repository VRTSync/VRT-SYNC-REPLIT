import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../../api";
import { getSchedule, uploadToStorage } from "../../schedule/api";
import { getItem, filePath } from "../../synchub/api";
import { viewerKind } from "../../synchub/model";
import type { MeUser } from "../../session";
import { roleLabel } from "@workspace/roles";
import { units, type Item, type Scene, type Data, type Work, type XY } from "../data";
import { label } from "../kinds";
import { Zones } from "../views/Water";
import { date, money, type InvoiceList } from "../../invoices/model";
import { MapIcon } from "../icons";

const tabs = ["Details", "Work", "Notes", "Photos"];
const encode = encodeURIComponent;
const readable = (key: string) => label(key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "));
export const assetEditor = (id: string) => `/web/admin/community/${encode(id)}/assets`;
export function Retry({ retry }: { retry: () => void }) {
  return (
    <p role="alert">
      Could not load.{" "}
      <button data-testid="panel-retry" onClick={retry}>
        Try again
      </button>
    </p>
  );
}
function UnitNumbers({ item, value, saved }: { item: Item; value: string; saved: () => void }) {
  const [text, type] = useState(value),
    [msg, say] = useState(""),
    [busy, wait] = useState(false);
  async function save() {
    wait(true);
    say("");
    try {
      await api("/api/assets/" + encode(item.id) + "/properties", {
        method: "PUT",
        body: { properties: [{ key: "units", value: text.trim() }] },
      });
      saved();
    } catch (e) {
      say(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="mue">
      <label>
        Unit numbers
        <input
          data-testid="unit-numbers"
          placeholder="201-208, 301"
          value={text}
          maxLength={2000}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <button
        className="mbtn"
        data-testid="save-units"
        disabled={busy || text.trim() === value}
        onClick={save}
      >
        Save
      </button>
      {msg && <p role="alert">{msg}</p>}
    </div>
  );
}
type Props = {
  data: Data;
  item: Item;
  user: MeUser;
  scene: Scene;
  box: boolean;
  pick: (i: Item) => void;
  suggest: (details?: boolean) => void;
  point?: XY;
  /** The unit someone just searched for. */
  find?: string;
};
export function ItemPanel({ data, item: i, user, scene, box, pick, suggest, point, find }: Props) {
  const [tab, set] = useState(0),
    [seen, visit] = useState([0]),
    [msg, notify] = useState("");
  const cache = useQueryClient();
  const refresh = () => {
    void record.refetch();
    void cache.invalidateQueries({ queryKey: ["map-items"] });
  };
  const staff = data.can.edit,
    crew = viewerKind(user.role) === "crew",
    community = data.community.id;
  const path = "/api/assets/" + encode(i.id);
  const record = useQuery({
    queryKey: ["asset-details", user.id, i.id],
    retry: false,
    staleTime: 0,
    queryFn: ({ signal }) => api<{ properties: { key: string; value: string }[] }>(path, { signal }),
  });
  const properties = {
    ...i.props,
    ...Object.fromEntries((record.data?.properties ?? []).map((p) => [p.key, p.value])),
  };
  const visible = (k: string) =>
    !(
      /^(sqFt|clearOrder|controllerColor|zoneColor|id)$|(?:Ref|Id|ID|_id)$/.test(k) ||
      /price|cost|amount|rateCents/i.test(k)
    );
  const doors = units({ ...i, props: properties });
  const details = Object.entries(properties).filter(
    ([k, v]) => v && !(k === "units" && doors.length > 1) && visible(k) && !/^\s*\$\s*\d/.test(v),
  );
  const controller =
    i.subLayerKey === "zone" && scene.irrigation.controllers.find((c) => c.id === scene.clocks.get(i.id));
  const zones = i.subLayerKey === "controller" ? scene.irrigation.children(i.id) : [];
  const missing = i.missing?.filter(visible);
  const key = ["map-tab", user.id, i.id];
  const work = useQuery({
    queryKey: ["asset-work", i.id, user.id],
    staleTime: 0,
    enabled: seen.includes(1),
    retry: false,
    queryFn: async ({ signal }) => {
      const [jobs, history, schedule, bills] = await Promise.all([
        api<{ items: Work[] }>(path + "/work", { signal }),
        crew
          ? []
          : api<{ id: string; completedAt: string; task: { title: string } }[]>(path + "/history", {
              signal,
            }),
        !crew && data.can.seeSchedule ? getSchedule(community, signal) : null,
        crew
          ? null
          : api<InvoiceList>("/api/app/invoices?" + new URLSearchParams({ communityId: community, assetId: i.id }), { signal }),
      ]);
      const invoices = bills?.invoices ?? [];
      const visits = (schedule?.contracts ?? [])
        .flatMap((c) =>
          c.services
            .filter((s) => s.covers?.includes(i.type))
            .flatMap((s) =>
              s.windows.flatMap((w) =>
                w.completion ? [{ id: w.id, name: s.name, date: w.completion.completedOn }] : [],
              ),
            ),
        )
        .sort((a, b) => b.date.localeCompare(a.date));
      return { jobs: jobs.items, history, visits, invoices, count: jobs.items.length + history.length + visits.length + invoices.length };
    },
  });
  const notes = useQuery({
    queryKey: [...key, "notes"],
    staleTime: 0,
    enabled: seen.includes(2),
    retry: false,
    queryFn: ({ signal }) =>
      api<{ id: string; createdBy: string; creatorName: string; createdAt: string; noteText: string }[]>(
        path + "/notes",
        { signal },
      ),
  });
  const members = useQuery({
    queryKey: ["map-members", user.id, community],
    enabled: !!notes.data?.length && seen.includes(2),
    retry: false,
    queryFn: ({ signal }) =>
      api<{ userId: string; role: string }[]>("/api/communities/" + encode(community) + "/members", {
        signal,
      }),
  });
  const photos = useQuery({
    queryKey: [...key, "photos"],
    staleTime: 0,
    enabled: seen.includes(3),
    retry: false,
    queryFn: async ({ signal }) => {
      const [own, orders] = await Promise.all([
        api<{ url: string; createdAt: string; capturedAt?: string }[]>(path + "/attachments", { signal }),
        api<{ items: Work[] }>(path + "/work", { signal }),
      ]);
      const result = own.map((p) => ({ url: p.url, at: p.capturedAt || p.createdAt, name: i.name }));
      // Completion photos are not included in the summary photo count.
      const queue = orders.items.slice();
      async function worker() {
        while (queue.length) {
          const job = queue.shift()!;
          const order = await getItem(job.id, signal);
          for (const p of order.photos)
            result.push({ url: filePath(p.fileId), at: p.at, name: `Work order #${job.number}` });
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker));
      return result.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    },
  });
  const counts = [
    details.length + 1 + Number(i.sqFt != null),
    work.data?.count,
    notes.data?.length,
    photos.data?.length,
  ];
  const [note, type] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [file, choose] = useState<File>();
  const noteKey = useRef(""),
    upload = useRef({ id: "", url: "" });
  async function save(action: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await action();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  function content(q: typeof work | typeof notes | typeof photos, body: ReactNode) {
    return q.isError ? (
      <Retry retry={() => q.refetch()} />
    ) : q.isPending ? (
      <p role="status">Loading…</p>
    ) : counts[tab] ? (
      body
    ) : (
      <p>No {tabs[tab].toLowerCase()} yet.</p>
    );
  }
  function change(n: number) {
    set(n);
    visit((old) => (old.includes(n) ? old : [...old, n]));
    document.getElementById("mp-tab-" + n)?.focus();
  }
  useEffect(() => {
    notify("");
  }, [tab]);
  return (
    <>
      <div className="mdt" role="tablist" aria-label="Item information">
        {tabs.map((name, n) => (
          <button
            id={"mp-tab-" + n}
            key={name}
            role="tab"
            tabIndex={tab === n ? 0 : -1}
            aria-controls="mp-content"
            aria-selected={tab === n}
            data-testid={"item-" + name}
            onClick={() => change(n)}
            onKeyDown={(e) => {
              const next = (
                { ArrowRight: (n + 1) % 4, ArrowLeft: (n + 3) % 4, Home: 0, End: 3 } as Record<string, number>
              )[e.key];
              if (next != null) {
                e.preventDefault();
                change(next);
              }
            }}
          >
            {name}
            {!!counts[n] && <span>{counts[n]}</span>}
          </button>
        ))}
      </div>
      <div id="mp-content" role="tabpanel" tabIndex={0} aria-labelledby={"mp-tab-" + tab} className="mdb">
        {tab === 0 &&
          (record.isError ? (
            <Retry retry={() => record.refetch()} />
          ) : record.isPending ? (
            <p role="status">Loading…</p>
          ) : (
            <>
              <dl>
                <dt>Type</dt>
                <dd>{label(i.type)}</dd>
                {i.sqFt != null && (
                  <>
                    <dt>Size</dt>
                    <dd>{i.sqFt.toLocaleString()} sq ft</dd>
                  </>
                )}
                {details.map(([k, v]) => (
                  <div key={k}>
                    <dt>{readable(k)}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {!details.length && !doors.length && i.sqFt == null && <p>No other details recorded.</p>}
              {doors.length > 1 && (
                <>
                  <h4 className="mfh">Units in this building</h4>
                  <div className="mun" data-testid="item-units">
                    {doors.map((u) => (
                      <span key={u} className={find?.toLowerCase() === u.toLowerCase() ? "on" : undefined}>
                        {u}
                      </span>
                    ))}
                  </div>
                </>
              )}
              {staff && ["building", "garage", "mailbox"].includes(i.type) && record.data && (
                <UnitNumbers key={properties.units} item={i} value={properties.units || ""} saved={refresh} />
              )}
              {!!zones.length && (
                <>
                  <h4 className="mfh">Zones on this controller</h4>
                  <div className="mzz">
                    {zones.map((z) => (
                      <button key={z.id} data-testid={"item-zone-" + z.id} onClick={() => pick(z)}>
                        <i style={{ background: scene.irrigation.colors.get(i.id) }} />
                        <b>{z.props.zoneNumber ? "Zone " + z.props.zoneNumber : z.name}</b>
                        <small>{z.props.zoneType?.replace(/\?+/g, "").replace(/[_-]/g, " ")}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {controller && (
                <button className="mp-row" data-testid="item-controller" onClick={() => pick(controller)}>
                  Controller: {controller.name}
                </button>
              )}
              {box && (
                <>
                  <h4>Zones in this valve box</h4>
                  <Zones zones={scene.irrigation.boxByZone.get(i.id) || []} pick={pick} />
                </>
              )}
              {!!missing?.length && (staff || viewerKind(user.role) === "am") && (
                <p className="mi-missing">
                  Missing: {missing.map((k) => readable(k).toLowerCase()).join(", ")}{" "}
                  {staff ? (
                    <a data-testid="add-detail" href={assetEditor(community)}>
                      Add it
                    </a>
                  ) : (
                    data.can.suggest && (
                      <button data-testid="suggest-detail" onClick={() => suggest(true)}>
                        Suggest it
                      </button>
                    )
                  )}
                </p>
              )}
              {!point && <p>No spot marked</p>}
            </>
          ))}
        {tab === 1 &&
          content(
            work,
            <>
              {work.data?.jobs.map((j) => (
                <Link
                  key={j.id}
                  className="mp-row"
                  data-testid={"asset-work-" + j.id}
                  href={"/synchub/items/" + encode(j.id)}
                >
                  #{j.number} {j.title}
                  <small>{j.status.label}</small>
                </Link>
              ))}
              {!!work.data?.invoices.length && <h4>Invoices</h4>}
              {work.data?.invoices.map((v) => (
                <a key={v.id} className="mp-row" data-testid={"asset-invoice-" + v.id} href={v.pdf?.href} target="_blank" rel="noreferrer">
                  {v.work && v.pdf ? v.pdf.name : v.title}
                  <small>
                    {[date(v.invoiceDate, { month: "short", day: "numeric", year: "numeric" }), v.amount != null && money(v.amount), v.contractor].filter(Boolean).join(" · ")}
                  </small>
                </a>
              ))}
              {!!work.data?.visits.length && <h4>Contract visits</h4>}
              {work.data?.visits.map((v) => (
                <p key={v.id}>
                  {v.name} · {v.date}
                </p>
              ))}
              {!!work.data?.history.length && <h4>Before SyncHub</h4>}
              {work.data?.history.map((h) => (
                <p key={h.id}>
                  {h.task.title} · {new Date(h.completedAt).toLocaleDateString()}
                </p>
              ))}
            </>,
          )}
        {tab === 2 && (
          <>
            <textarea
              aria-label="Add a note"
              placeholder="Add a note"
              data-testid="item-note"
              maxLength={1000}
              disabled={busy}
              value={note}
              onChange={(e) => {
                type(e.target.value);
                noteKey.current = "";
              }}
            />
            <small>Everyone on this property can read notes.</small>
            <button
              className="mi-primary"
              data-testid="post-note"
              disabled={busy || !note.trim()}
              onClick={() =>
                save(async () => {
                  await api(path + "/notes", {
                    method: "POST",
                    body: {
                      noteText: note.trim(),
                      idempotencyKey: (noteKey.current ||= crypto.randomUUID()),
                    },
                  });
                  type("");
                  noteKey.current = "";
                  await notes.refetch();
                })
              }
            >
              Add note
            </button>
            {content(
              notes,
              notes.data?.map((n) => {
                const own = user.id === n.createdBy,
                  role = own ? user.role : members.data?.find((m) => m.userId === n.createdBy)?.role;
                return (
                  <article key={n.id}>
                    <b>{n.creatorName || "Unknown author"}</b>
                    <small>
                      {role ? roleLabel(role) : "Role unavailable"} · {new Date(n.createdAt).toLocaleString()}
                    </small>
                    <p>{n.noteText}</p>
                    {(own || staff) && (
                      <button
                        data-testid={"delete-note-" + n.id}
                        disabled={busy}
                        onClick={() => {
                          if (confirm("Delete this note?"))
                            void save(async () => {
                              await api(path + "/notes/" + encode(n.id), { method: "DELETE" });
                              await notes.refetch();
                            });
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </article>
                );
              }),
            )}
          </>
        )}
        {tab === 3 && (
          <>
            {staff && (
              <>
                <label>
                  Add photo
                  <input
                    data-testid="item-file"
                    type="file"
                    accept="image/*"
                    disabled={busy}
                    onChange={(e) => {
                      choose(e.target.files?.[0]);
                      upload.current = { id: crypto.randomUUID(), url: "" };
                      e.target.value = "";
                    }}
                  />
                </label>
                {file && (
                  <button
                    className="mi-primary"
                    data-testid="upload-item"
                    disabled={busy}
                    onClick={() =>
                      save(async () => {
                        if (!file.type.startsWith("image/")) throw Error("Choose an image.");
                        const u = upload.current;
                        u.url ||= await uploadToStorage(file);
                        await api(path + "/attachments", {
                          method: "POST",
                          body: { uploadURL: u.url, idempotencyKey: u.id },
                        });
                        choose(undefined);
                        await photos.refetch();
                      })
                    }
                  >
                    Upload {file.name}
                  </button>
                )}
              </>
            )}
            {content(
              photos,
              <div className="mi-photos">
                {photos.data?.map((p, n) => (
                  <a
                    key={p.url}
                    data-testid={"item-photo-" + n}
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <img src={p.url} alt={p.name} loading="lazy" />
                    <small>{p.name}</small>
                  </a>
                ))}
              </div>,
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {data.can.createWork && (
          <Link
            className="mi-primary"
            data-testid="item-new"
            href={"/synchub?new=service_request&asset=" + encode(i.id)}
          >
            New work order here
          </Link>
        )}
        {data.can.suggest && (
          <button data-testid="item-suggest" onClick={() => suggest()}>
            <MapIcon name="flag" size={14} />
            Suggest a change
          </button>
        )}
        {point && (
          <a
            data-testid="directions"
            href={`https://www.google.com/maps/dir/?api=1&destination=${point[1]},${point[0]}`}
            target="_blank"
            rel="noreferrer"
            className="mico"
            title="Directions"
            aria-label="Directions"
          >
            <MapIcon name="directions" size={15} />
          </a>
        )}
        <button
          data-testid="copy-item"
          className="mico"
          title="Copy link"
          aria-label="Copy link"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                location.origin + "/app/map?" + new URLSearchParams({ community, item: i.id }),
              );
              notify("Link copied");
            } catch {
              notify("Could not copy link.");
            }
          }}
        >
          <MapIcon name="link" size={15} />
        </button>
        <span role="status">{msg}</span>
      </footer>
    </>
  );
}
