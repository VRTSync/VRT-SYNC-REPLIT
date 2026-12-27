import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { getItems, type HubRow } from "../synchub/api";
import { CATEGORY_LABEL, CATEGORIES, type Category } from "../synchub/model";
import { Row, CategoryTile } from "../synchub/Row";
import { HubMark } from "../ui/HubMark";
import { Section } from "../ui/Section";
import { Unavailable } from "./NeedsCard";
import type { DashboardProperty } from "./types";

type Props = {
  id: string;
  userId: string;
  board: boolean;
  work?: DashboardProperty["work"];
  unavailable: boolean;
  retry: () => void;
};
export function OpenWork({ id, userId, board, work, unavailable, retry }: Props) {
  const [category, select] = useState<Category | null>(null);
  const [, navigate] = useLocation();
  const open = (item: string) => navigate("/synchub/items/" + encodeURIComponent(item));
  const failed = unavailable || work === null;
  const query = useQuery({
    queryKey: ["synchub", "dashboard", userId, id, category],
    enabled: !failed,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const rows: HubRow[] = [];
      let cursor: string | null = null;
      do {
        const page = await getItems(
          id,
          { filter: "open", sort: "recent", category, finished: null, kind: null, q: "" },
          cursor,
          signal,
        );
        rows.push(...page.items.filter((i) => i.status.key !== "moved"));
        cursor = page.nextCursor;
      } while (cursor && rows.length < 5);
      return rows.slice(0, 5);
    },
  });
  const rows = query.data ?? [];
  const more = (work?.open ?? 0) - rows.length;
  return (
    <Section
      title="Open work"
      icon={<HubMark size={18} />}
      count={failed ? undefined : work?.open}
      className={"vrt-hub d-open" + (board ? " vrt-dash-needs" : "")}
      headingId="open-heading"
      data-testid="section-open"
      flush
      action={
        <Link className="vrt-sec-action" href="/synchub" data-testid="open-hub">
          Open SyncHub
        </Link>
      }
    >
      {!board && work && (
        <div className="d-categories">
          {CATEGORIES.filter((c, i) => i < 4 || work.byCategory[c] || category === c).map((c) => (
            <button
              key={c}
              data-testid={"filter-" + c}
              disabled={!work.byCategory[c]}
              aria-pressed={category === c}
              onClick={() => select(category === c ? null : c)}
            >
              <CategoryTile row={{ category: c }} />
              <span>
                <b>{work.byCategory[c]}</b>
                {CATEGORY_LABEL[c]}
              </span>
            </button>
          ))}
        </div>
      )}
      {failed || query.isError ? (
        <Unavailable testId="retry-open" retry={failed ? retry : () => void query.refetch()} />
      ) : query.isPending ? (
        <div className="d-feedback" role="status">
          Loading work orders…
        </div>
      ) : !rows.length ? (
        <div className="d-feedback">No open work orders right now.</div>
      ) : (
        rows.map((row) =>
          board ? (
            <button key={row.id} className="d-line" data-testid={"board-" + row.id} onClick={() => open(row.id)}>
              <CategoryTile row={row} />
              <span className="d-copy">
                <b>{row.title}</b>
                <small>
                  #{row.number} · {row.status.label} · waiting on {row.waitingOn.label}
                </small>
              </span>
            </button>
          ) : (
            <div key={row.id} className={"d-bar cat-" + row.category}>
              <Row row={{ ...row, photoCount: 0, locationText: null }} onOpen={open} />
            </div>
          ),
        )
      )}
      {board && !failed && query.isSuccess && more > 0 && (
        <Link className="d-more" data-testid="board-more" href="/synchub?filter=open">
          {more} more in SyncHub
        </Link>
      )}
    </Section>
  );
}
