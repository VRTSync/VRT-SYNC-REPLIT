import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { api } from "../../api";
import { Row } from "../../synchub/Row";
import { parseQuery } from "../../synchub/model";
import { useHubList } from "../../synchub/api";
import {
  getSchedule,
  scheduleKey,
  type ScheduleResponse,
} from "../../schedule/api";
import { Section } from "../../ui/Section";
import { date } from "../model";
import { Load, Line, day, today, type Community } from "./shared";

export function Work({ id }: { id: string }) {
  const [finished, set] = useState(false),
    [limit, more] = useState(10),
    [, go] = useLocation();
  const q = useHubList(
    id,
    parseQuery("filter=" + (finished ? "done" : "open"), false),
  );
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [],
    count = q.data?.pages[0].counts[finished ? "done" : "open"];
  return (
    <Section
      icon="hub"
      title="Work orders"
      count={q.isPlaceholderData ? undefined : count}
      action={
        <a data-testid="hub-open" href="/app/synchub">
          Open in SyncHub
        </a>
      }
    >
      <button
        className="btn btn-secondary"
        data-testid="finished"
        role="switch"
        aria-checked={finished}
        onClick={() => {
          set(!finished);
          more(10);
        }}
      >
        Finished: {finished ? "On" : "Off"}
      </button>
      {q.isPending || q.isError || q.isPlaceholderData ? (
        <Load error={q.isError} retry={q.refetch} />
      ) : !rows.length ? (
        <p>No {finished ? "finished" : "open"} work orders.</p>
      ) : (
        <div className="vrt-synchub">
          <div className="sh-list">
            {rows.slice(0, limit).map((row) => (
              <Row
                row={row}
                key={row.id}
                onOpen={(key) =>
                  go("/synchub/items/" + encodeURIComponent(key))
                }
              />
            ))}
          </div>
          {(rows.length > limit || q.hasNextPage) && (
            <button
              data-testid="work-more"
              className="btn btn-secondary"
              disabled={q.isFetching}
              onClick={async () => {
                if (rows.length < limit + 10 && q.hasNextPage)
                  await q.fetchNextPage();
                more(limit + 10);
              }}
            >
              Show more
            </button>
          )}
        </div>
      )}
    </Section>
  );
}
export function Schedule({ id, row }: { id: string; row?: Community }) {
  // The community endpoint only includes contracts covering today. The next
  // end shown on Overview can belong to an upcoming agreement instead.
  const upcoming =
    row?.steps.contract.contracts
      .filter((c) => c.startDate > today())
      .map((c) => c.id) ?? [];
  const q = useQuery({
    queryKey: ["staff", ...scheduleKey(id), upcoming],
    queryFn: async ({ signal }) => {
      const current = await getSchedule(id, signal);
      const missing = upcoming.filter(
        (key) => !current.contracts.some((c) => c.id === key),
      );
      const future = await Promise.all(
        missing.map((key) =>
          api<ScheduleResponse>(
            `/api/contracts/${encodeURIComponent(key)}/schedule`,
            { signal },
          ),
        ),
      );
      return {
        ...current,
        contracts: [
          ...current.contracts,
          ...future.flatMap((result) => result.contracts),
        ],
      };
    },
    retry: false,
  });
  return (
    <Section
      title="Contract and schedule"
      icon="calendar"
      action={
        <a data-testid="schedule-open" href="/app/schedule">
          Open Schedule
        </a>
      }
    >
      {row && (
        <p>
          {row.servicesDone} of {row.servicesCounted} services done ·{" "}
          {row.inSystem.services.overdue} overdue
        </p>
      )}
      {!q.data || q.isError ? (
        <Load error={q.isError} retry={q.refetch} />
      ) : !q.data.contracts.length ? (
        "No contracts yet."
      ) : (
        q.data.contracts.map((c) => (
          <article key={c.id}>
            <Line
              label={c.title}
              action={
                <a
                  data-testid={"edit-" + c.id}
                  href={
                    "/app/schedule/contract/" +
                    encodeURIComponent(c.id) +
                    "/edit"
                  }
                >
                  Edit contract
                </a>
              }
            >
              {day(c.startDate)} – {day(c.endDate)}
              <br />
              {c.company?.name}
            </Line>
            {!c.services.length
              ? "No services yet."
              : c.services.map((s) => (
                  <Line key={s.id} label={s.name}>
                    {s.windows.length
                      ? s.windows.map((w) => (
                          <div key={w.id}>
                            {day(w.startDate)} – {day(w.endDate)} ·{" "}
                            <b
                              className={w.state === "overdue" ? "cv-late" : ""}
                            >
                              {w.state.replaceAll("_", " ")}
                            </b>
                          </div>
                        ))
                      : s.cadenceText ||
                        s.includedText ||
                        s.kind.replaceAll("_", " ")}
                  </Line>
                ))}
          </article>
        ))
      )}
    </Section>
  );
}
type FileRow = { id: string; name: string; createdAt: string };
async function getFiles(id: string, signal: AbortSignal) {
  const pending = [{ id: "", path: "" }],
    seen = new Set<string>(),
    rows: (FileRow & { folder: string })[] = [];
  for (const folder of pending) {
    if (seen.has(folder.id)) continue;
    seen.add(folder.id);
    const params = new URLSearchParams({ communityId: id });
    if (folder.id) params.set("folderId", folder.id);
    const result = await api<{
      files: FileRow[];
      folders: { id: string; name: string }[];
    }>("/api/drive?" + params, { signal });
    for (const f of result.files)
      rows.push({ ...f, folder: folder.path || "Root" });
    for (const f of result.folders)
      pending.push({
        id: f.id,
        path: [folder.path, f.name].filter(Boolean).join(" / "),
      });
  }
  return rows;
}
export function Documents({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ["staff", "drive", id],
    queryFn: ({ signal }) => getFiles(id, signal),
    retry: false,
  });
  return (
    <Section title="Documents" icon="file" count={q.data?.length}>
      {!q.data || q.isError ? (
        <Load error={q.isError} retry={q.refetch} />
      ) : !q.data.length ? (
        "No documents yet."
      ) : (
        q.data.map((f) => (
          <Line
            key={f.id}
            label={f.name}
            action={
              <a
                download
                data-testid={"download-" + f.id}
                href={
                  "/api/drive/files/" + encodeURIComponent(f.id) + "/download"
                }
              >
                Download
              </a>
            }
          >
            {f.folder} · {date(f.createdAt)}
          </Line>
        ))
      )}
    </Section>
  );
}
type Invoice = {
  id: string;
  invoiceNumber: string | null;
  referenceNumber: string | null;
  completionDate: string;
  cost: number;
  serviceType: string;
};
export function Invoices({ id }: { id: string }) {
  const filter = "?communityId=" + encodeURIComponent(id);
  const q = useQuery({
    queryKey: ["staff", "invoices", id],
    queryFn: ({ signal }) =>
      api<Invoice[]>("/api/invoices" + filter, { signal }),
    retry: false,
  });
  const year = today().slice(0, 4);
  return (
    <Section
      title="Invoices"
      icon="dollar"
      action={
        <Link data-testid="invoices-open" href={"/invoices?community=" + encodeURIComponent(id)}>
          Open Invoices
        </Link>
      }
    >
      {!q.data || q.isError ? (
        <Load error={q.isError} retry={q.refetch} />
      ) : !q.data.length ? (
        "No invoices yet."
      ) : (
        <>
          <p>
            {q.data.filter((i) => i.completionDate.startsWith(year)).length}{" "}
            this year
          </p>
          {q.data.map((i) => (
            <Line
              key={i.id}
              label={i.invoiceNumber || i.serviceType}
              action={
                <strong>
                  {i.cost.toLocaleString("en-US", {
                    style: "currency",
                    currency: "USD",
                  })}
                </strong>
              }
            >
              Work order: Not linked{" "}
              {i.referenceNumber && <>· Reference: {i.referenceNumber}</>}
              <br />
              {day(i.completionDate)}
            </Line>
          ))}
        </>
      )}
    </Section>
  );
}
