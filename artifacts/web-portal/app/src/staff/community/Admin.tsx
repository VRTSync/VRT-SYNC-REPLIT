import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { roleLabel } from "@workspace/roles";
import { api, errorMessage } from "../../api";
import { isHoa } from "../../session";
import { Section } from "../../ui/Section";
import { useUsersOverview } from "../../users/useUsers";
import { PROPERTY_ASSIGNABLE_ROLES } from "../../users/roles";
import { LimitWindow } from "../../synchub/LimitWindow";
import { dollars } from "../../synchub/model";
import { Choose } from "../Actions";
import { Panel } from "../Common";
import { date, stages, useStaff } from "../model";
import { Line, Load, legacy, type Community } from "./shared";
type Props = { row: Community; refresh: () => Promise<void> };
type Person = {
  id: string;
  displayName: string;
  username: string;
  role: string;
  companyName: string | null;
  lastActiveAt: string | null;
  joinedAt: string | null;
};
export function People({
  row,
  refresh,
}: {
  row: Pick<Community, "id" | "name">;
  refresh: Props["refresh"];
}) {
  const id = encodeURIComponent(row.id),
    q = useStaff<Person[]>(`communities/${id}/people`);
  const [modal, open] = useState<"company" | "members" | null>(null),
    [search, find] = useState(""),
    [selected, set] = useState<string[]>([]);
  const users = useUsersOverview(!!modal);
  const change = useMutation({
    mutationFn: (person?: Person) =>
      api(
        `/api/communities/${id}/members` +
          (person ? "/" + encodeURIComponent(person.id) : ""),
        person
          ? { method: "DELETE" }
          : { method: "POST", body: { userIds: selected } },
      ),
    onSuccess: async () => {
      await refresh();
      open(null);
      set([]);
      find("");
    },
  });
  if (!q.data || q.isError) return <Load error={q.isError} retry={q.refetch} />;
  const roster = q.data,
    roles = [...new Set(roster.map((u) => u.role))].sort();
  const candidates =
    users.data?.users.filter(
      (u) =>
        u.isActive &&
        PROPERTY_ASSIGNABLE_ROLES.has(u.role) &&
        !roster.some((p) => p.id === u.id) &&
        `${u.displayName} ${u.username}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    ) ?? [];
  const error = change.error && (
    <p role="alert">{errorMessage(change.error)}</p>
  );
  return (
    <Section
      title="People"
      icon="users"
      count={roster.length}
      tone="navy"
      action={
        <a data-testid="add-person" href={`/app/users?add=1&community=${id}`}>
          + Add person
        </a>
      }
    >
      <div className="cv-actions">
        <button
          className="btn btn-secondary"
          data-testid="add-members"
          onClick={() => open("members")}
        >
          Add existing people
        </button>
        <button
          className="btn btn-secondary"
          data-testid="add-company"
          onClick={() => open("company")}
        >
          Add company
        </button>
      </div>
      {!modal && error}
      {!roster.length && <p>Nobody added yet.</p>}
      {roles.map((role) => (
        <article key={role}>
          <h3>{roleLabel(role)}</h3>
          {roster
            .filter((p) => p.role === role)
            .map((p) => (
              <Line
                key={p.id}
                label={
                  <>
                    {p.displayName}
                    <small>{p.username}</small>
                  </>
                }
                action={
                  <>
                    <a
                      data-testid={"manage-" + p.id}
                      href={"/app/users?person=" + encodeURIComponent(p.id)}
                    >
                      Manage
                    </a>
                    {!isHoa(role) && p.joinedAt && (
                      <button
                        className="btn btn-secondary"
                        data-testid={"remove-" + p.id}
                        disabled={change.isPending}
                        onClick={() => {
                          if (
                            confirm(
                              `Remove ${p.displayName} from ${row.name}? They will lose membership access to this community, including its map, work orders and schedule. Their account will not be deleted.`,
                            )
                          )
                            change.mutate(p);
                        }}
                      >
                        Remove from this community
                      </button>
                    )}
                  </>
                }
              >
                {p.companyName}
                {p.joinedAt && <small>Joined {date(p.joinedAt)}</small>}
                <small>
                  Last active:{" "}
                  {p.lastActiveAt ? (
                    date(p.lastActiveAt)
                  ) : (
                    <span className="cv-amber">Hasn't signed in yet</span>
                  )}
                </small>
              </Line>
            ))}
        </article>
      ))}
      {modal &&
        (users.data && modal === "company" ? (
          <Choose
            row={row}
            refresh={refresh}
            overview={users.data}
            close={() => open(null)}
            allCompanies
          />
        ) : (
          <Panel
            title="Add access"
            close={() => {
              if (!change.isPending) open(null);
            }}
          >
            <div className="usr-drawer-body st-form">
              {!users.data ? (
                <Load error={users.isError} retry={users.refetch} />
              ) : (
                <>
                  <input
                    type="search"
                    placeholder="Search users"
                    aria-label="Search users"
                    data-testid="member-search"
                    value={search}
                    onChange={(e) => find(e.target.value)}
                  />
                  {!candidates.length ? (
                    "No matching people."
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      data-testid="select-members"
                      onClick={() =>
                        set(selected.length ? [] : candidates.map((u) => u.id))
                      }
                    >
                      {selected.length
                        ? "Clear selection"
                        : "Select all visible"}
                    </button>
                  )}
                  {candidates.map((u) => (
                    <label key={u.id}>
                      <input
                        type="checkbox"
                        data-testid={"member-" + u.id}
                        checked={selected.includes(u.id)}
                        onChange={(e) =>
                          set(
                            e.target.checked
                              ? [...selected, u.id]
                              : selected.filter((i) => i !== u.id),
                          )
                        }
                      />
                      {u.displayName} · {u.username} · {roleLabel(u.role)}
                    </label>
                  ))}
                  {error}
                  <button
                    data-testid="grant-people"
                    className="btn btn-primary"
                    disabled={!selected.length || change.isPending}
                    onClick={() => change.mutate(undefined)}
                  >
                    Add selected ({selected.length})
                  </button>
                </>
              )}
            </div>
          </Panel>
        ))}
    </Section>
  );
}
type Pack = {
  id: string;
  packVersion: number;
  createdAt: string;
  checksum: string;
};
export function Settings({
  row,
  refresh,
  edit,
}: Props & { edit: (field: "name" | "stage") => void }) {
  const id = encodeURIComponent(row.id),
    filter = "?communityId=" + id,
    base = "/api/communities/" + id;
  const [limit, show] = useState(false),
    locked = !!row.mapCreatorLockedAt;
  const users = useUsersOverview(!!row.profile.liveBy);
  const by = users.data?.users.find((u) => u.id === row.profile.liveBy);
  const packs = useQuery({
    queryKey: ["staff", "packs", id],
    queryFn: ({ signal }) =>
      api<Pack[]>("/api/offline-packs" + filter, { signal }),
    retry: false,
  });
  const summary = useQuery({
    queryKey: ["staff", "summary", id],
    queryFn: ({ signal }) =>
      api<{ tasksCount: number }>("/api/admin/summary" + filter, { signal }),
    retry: false,
  });
  const change = useMutation({
    mutationFn: (action: "lock" | "build" | Pack) =>
      action === "lock"
        ? api(base + "/map-creator-lock", {
            method: "PATCH",
            body: { locked: !locked },
          })
        : action === "build"
          ? api(base + "/generate-offline-pack", { method: "POST" })
          : api("/api/offline-packs/" + encodeURIComponent(action.id), {
              method: "DELETE",
            }),
    onSuccess: refresh,
  });
  const [board, setBoard] = useState("");
  const boardOk = /^\d{1,2}$/.test(board) && Number(board) >= 1 && Number(board) <= 50;
  const places = useMutation({
    mutationFn: (boardMemberLimit: number) => api("/api/staff/communities/" + id, { method: "PATCH", body: { boardMemberLimit } }),
    onSuccess: async () => {
      await refresh();
      setBoard("");
    },
  });
  return (
    <Section title="Settings" icon="settings" tone="navy">
      <Line
        label="Name and address"
        action={
          <button
            className="btn btn-secondary"
            data-testid="edit-name"
            onClick={() => edit("name")}
          >
            Edit
          </button>
        }
      >
        {[row.name, row.address, row.city].filter(Boolean).join(", ")}
      </Line>
      <Line
        label="Stage"
        action={
          <button
            className="btn btn-secondary"
            data-testid="edit-stage"
            onClick={() => edit("stage")}
          >
            Edit
          </button>
        }
      >
        {stages[row.stage]}
        {row.profile.liveAt && (
          <small>
            Went live {date(row.profile.liveAt)}
            {row.profile.liveBy &&
              " · " + (by?.displayName ?? row.profile.liveBy)}
          </small>
        )}
      </Line>
      <Line
        label="Approval limit"
        action={
          <button
            className="btn btn-secondary"
            data-testid="limit-change"
            onClick={() => show(true)}
          >
            Change
          </button>
        }
      >
        {dollars(row.approvalLimitCents)}
      </Line>
      <Line
        label="Board Member places"
        action={
          !board && (
            <button className="btn btn-secondary" data-testid="board-limit-change" onClick={() => setBoard(String(row.boardMemberLimit))}>
              Change
            </button>
          )
        }
      >
        {board ? (
          <form
            className="usr-form-actions"
            onSubmit={(e) => {
              e.preventDefault();
              if (boardOk) places.mutate(Number(board));
            }}
          >
            <input
              className="usr-input" style={{ width: 84 }} type="number" min={1} max={50} aria-label="Board Member places" autoFocus
              value={board} onChange={(e) => setBoard(e.target.value)} data-testid="board-limit"
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={!boardOk || places.isPending} data-testid="board-limit-save">{places.isPending ? "Saving" : "Save"}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setBoard(""); places.reset(); }}>Cancel</button>
            {places.error && <p role="alert">{errorMessage(places.error)}</p>}
          </form>
        ) : (
          <>{row.boardMemberLimit}<small>Plus the HOA Admin. Lowering it doesn't turn anyone off.</small></>
        )}
      </Line>
      <Line
        label="Map editing"
        action={
          <button
            className="btn btn-secondary"
            data-testid="map-lock"
            disabled={change.isPending}
            onClick={() => change.mutate("lock")}
          >
            {locked ? "Unlock" : "Lock"} map
          </button>
        }
      >
        {locked ? "Locked" : "Open to Map Creators"}
      </Line>
      {change.error && <p role="alert">{errorMessage(change.error)}</p>}
      <Line
        label="Offline packs"
        action={
          <button
            className="btn btn-secondary"
            data-testid="rebuild"
            disabled={change.isPending}
            onClick={() => change.mutate("build")}
          >
            {change.isPending && change.variables === "build"
              ? "Rebuilding…"
              : "Rebuild"}
          </button>
        }
      >
        {!packs.data || packs.error ? (
          <Load error={packs.isError} retry={packs.refetch} />
        ) : !packs.data.length ? (
          "No offline packs yet."
        ) : (
          [...packs.data]
            .sort((a, b) => b.packVersion - a.packVersion)
            .map((p, i) => (
              <p key={p.id}>
                v{p.packVersion} · Built {date(p.createdAt)}{" "}
                <small>{p.checksum?.slice(0, 16)}</small>
                {i > 0 && (
                  <button
                    className="btn btn-secondary"
                    disabled={change.isPending}
                    data-testid={"delete-pack-" + p.id}
                    onClick={() => {
                      if (
                        confirm(
                          `Delete offline pack v${p.packVersion}? This cannot be undone.`,
                        )
                      )
                        change.mutate(p);
                    }}
                  >
                    Delete
                  </button>
                )}
              </p>
            ))
        )}
      </Line>
      {!summary.data || summary.error ? (
        <Load error={summary.isError} retry={summary.refetch} />
      ) : (
        summary.data.tasksCount > 0 && (
          <Line
            label="Old tasks"
            action={
              <a data-testid="old-tasks" href={legacy(row.id, "tasks")}>
                View
              </a>
            }
          >
            {summary.data.tasksCount} from before SyncHub
          </Line>
        )
      )}
      {limit && (
        <LimitWindow
          community={row}
          staff
          close={() => show(false)}
          done={() => {
            show(false);
            void refresh();
          }}
        />
      )}
    </Section>
  );
}
