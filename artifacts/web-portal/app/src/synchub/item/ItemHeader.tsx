import { useState } from "react";
import { Link } from "wouter";
import { Tag } from "../../ui/Tag";
import { CategoryTile, Status, Waiting, Meta } from "../Row";
import { isFinished, KIND_LABEL, type Kind } from "../model";
import type { HubItem, HubRow } from "../api";
import { registered } from "./actions";
import { Icon } from "../../shell/icons";
export type Position = { index: number; count: number; filter: string; step: (delta: number) => void };
export function ItemHeader({
  item: i,
  panel,
  position,
  close,
  unread,
  toast,
}: {
  item: HubItem;
  panel: boolean;
  position?: Position;
  close: () => void;
  unread: () => void;
  toast: (msg: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const href = "/synchub/items/" + encodeURIComponent(i.id);
  const row: HubRow = {
    ...i,
    needsMe: { needs: i.needsMe.needs, reason: i.needsMe.reason ?? null, todo: null },
    locationText: i.location.text,
    photoCount: i.photos.length,
    updatedAt: i.createdAt,
    unread: 0,
    reopened:
      i.status.key === "reopened" ||
      !!(i.reopen && !isFinished(i) && (!i.completion || i.reopen.at > i.completion.at)),
  };
  const state = i.override?.state;
  async function copy() {
    try {
      await navigator.clipboard.writeText(new URL("/app" + href, window.location.origin).href);
      toast("Link copied");
    } catch {
      toast("Couldn't copy link");
    }
  }
  return (
    <>
      <div className="ib-bar">
        <button
          data-testid="close-item"
          aria-label={panel ? "Close work order" : "Back to SyncHub"}
          onClick={close}
        >
          {panel ? "×" : "‹ SyncHub"}
        </button>
        <strong>
          <CategoryTile row={row} />
          {KIND_LABEL[i.type as Kind]} · #{i.number}
        </strong>
        {panel && (
          <Link data-testid="open-full" href={href}>
            Open full page
          </Link>
        )}
        {position && (
          <div className="ib-pos">
            <button
              aria-label="Previous work order"
              data-testid="previous-item"
              disabled={!position.index}
              onClick={() => position.step(-1)}
            >
              ‹
            </button>
            {position.index + 1} of {position.count} {position.filter}
            <button
              aria-label="Next work order"
              data-testid="next-item"
              disabled={position.index === position.count - 1}
              onClick={() => position.step(1)}
            >
              ›
            </button>
          </div>
        )}
        <div
          className="ib-more"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
          }}
          onKeyDown={(e) => {
            if (menu && e.key === "Escape") {
              e.stopPropagation();
              setMenu(false);
              e.currentTarget.querySelector("button")?.focus();
            }
          }}
        >
          <button
            aria-expanded={menu}
            aria-label="More options"
            data-testid="item-menu"
            onClick={() => setMenu(!menu)}
          >
            ⋯
          </button>
          {menu && (
            <div className="ib-menu" onClick={() => setMenu(false)}>
              <button data-testid="copy-link" onClick={copy}>
                Copy link
              </button>
              <button data-testid="print-item" onClick={() => window.print()}>
                Print or save as PDF
              </button>
              {i.lanes && (
                <button data-testid="mark-unread" onClick={unread}>
                  Mark as unread
                </button>
              )}
              {registered(i)
                .filter((a) => a.style === "menu")
                .map((a) => (
                  <button key={a.key} data-testid={"action-" + a.key} onClick={e=>{e.currentTarget.closest(".ib-more")?.querySelector("button")?.focus();a.open()}}>
                    {a.label}
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>
      <div className="ib-title">
        <CategoryTile row={row} />
        <div>
          <div className="ib-place" data-testid="item-property">
            <Icon name="home" size={13} /> {i.communityName}
          </div>
          <h1 data-testid="item-title">
            {i.title} {i.safety && <span className="tag-ro">Safety</span>}{" "}
            {row.reopened && <span className="tag-ro">Reopened</span>}
          </h1>
          <Meta row={row} />
        </div>
        <div className="ib-pills">
          <Status row={row} />
          {!isFinished(row) && !i.former && (
            <>
              <small>Waiting on</small>
              <Waiting row={row} />
            </>
          )}
          {state && ["pending", "confirmed", "disputed"].includes(state) && (
            <Tag tone="light" className={"ib-override " + state}>
              {state === "pending"
                ? `Staff override · waiting for ${i.price?.overLimit ? "HOA Admin" : "Property Manager"} to confirm`
                : `Override ${state}`}
            </Tag>
          )}
        </div>
      </div>
    </>
  );
}
