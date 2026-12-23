import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { useCommunity } from "../community";
import { isHoa, useMe } from "../session";
import { Icon } from "../shell/icons";
import { getRecentPropertyIds, recordRecentProperty } from "../storage";

export interface PropertyPickerProps {
  pageTitle: string;
  subjectLabel?: string;
  onPicked?: () => void;
  headingId?: string;
  className?: string;
  /** Optional note drawn on each property card. */
  badgeFor?: (communityId: string) => ReactNode;
  "data-testid"?: string;
}

/**
 * Shared property picker shown by property-scoped pages when "All properties" is selected.
 * Includes case-insensitive search, up to 3 per-user recent chips, arrow-key grid navigation,
 * and a link to pick from the Dashboard map. HOA roles never see it.
 */
export function PropertyPicker({
  pageTitle,
  subjectLabel = pageTitle.toLowerCase(),
  onPicked,
  headingId,
  className,
  badgeFor,
  "data-testid": testId = "state-pick-community",
}: PropertyPickerProps) {
  const { communities, setActive } = useCommunity();
  const me = useMe();
  const role = me.data?.user.role ?? "";
  const userId = me.data?.user.id ?? null;

  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const sorted = useMemo(
    () => [...communities].sort((a, b) => a.name.localeCompare(b.name)),
    [communities],
  );

  const byId = useMemo(() => new Map(sorted.map((c) => [c.id, c])), [sorted]);

  const recent = useMemo(() => {
    if (!userId) return [];
    const accessible = new Set(sorted.map((c) => c.id));
    return getRecentPropertyIds(userId, accessible)
      .slice(0, 3)
      .map((id) => byId.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [userId, sorted, byId]);

  const trimmed = query.trim().toLowerCase();
  const visible = useMemo(
    () => (trimmed ? sorted.filter((c) => c.name.toLowerCase().includes(trimmed)) : sorted),
    [sorted, trimmed],
  );

  // Autofocus search on desktop only so phones don't pop up the keyboard unexpectedly.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(min-width: 600px)").matches) {
      searchRef.current?.focus();
    }
  }, []);

  if (isHoa(role)) return null;

  const pick = (id: string) => {
    if (userId) recordRecentProperty(userId, id);
    setActive(id);
    onPicked?.();
  };

  const getCols = () => (typeof window !== "undefined" && window.matchMedia("(min-width: 600px)").matches ? 2 : 1);

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && visible.length > 0) {
      e.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (e.key === "Enter" && visible.length > 0) {
      e.preventDefault();
      pick(visible[0].id);
    }
  };

  const onItemKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const cols = getCols();
    let next = -1;
    if (e.key === "ArrowRight") next = Math.min(visible.length - 1, index + 1);
    else if (e.key === "ArrowLeft") next = Math.max(0, index - 1);
    else if (e.key === "ArrowDown") next = Math.min(visible.length - 1, index + cols);
    else if (e.key === "ArrowUp") {
      if (index - cols < 0) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      next = index - cols;
    } else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = visible.length - 1;
    else if (e.key === "Escape") {
      e.preventDefault();
      searchRef.current?.focus();
      return;
    } else {
      return;
    }
    e.preventDefault();
    itemRefs.current[next]?.focus();
  };

  return (
    <div className={className}>
      <div className="page-header">
        <div>
          <h1 id={headingId} data-testid="text-page-title">{pageTitle}</h1>
          <p className="vrt-picker-sub">Choose a property to see its {subjectLabel}.</p>
        </div>
      </div>

      <div className="vrt-picker-card" data-testid={testId}>
        <div className="vrt-picker-search">
          <Icon name="search" size={16} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={`Search ${communities.length} properties`}
            aria-label={`Search ${communities.length} properties`}
            data-testid="input-property-picker-search"
          />
        </div>

        {!trimmed && recent.length > 0 && (
          <div className="vrt-picker-group" data-testid="section-recent-properties">
            <h2 className="vrt-picker-label">Recent</h2>
            <div className="vrt-picker-recent">
              {recent.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="vrt-picker-chip"
                  onClick={() => pick(c.id)}
                  data-testid={"button-recent-property-" + c.id}
                >
                  <Icon name="home" size={14} />
                  <span>{c.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="vrt-picker-group">
          <h2 className="vrt-picker-label">{trimmed ? "Matches" : "All properties"}</h2>
          {visible.length === 0 ? (
            <p className="vrt-picker-empty" data-testid="text-picker-empty">
              {trimmed ? `No properties match "${query.trim()}".` : "No properties are assigned to your account yet."}
            </p>
          ) : (
            <div className="vrt-picker-grid" data-testid="grid-property-picker">
              {visible.map((c, idx) => (
                <button
                  key={c.id}
                  ref={(el) => { itemRefs.current[idx] = el; }}
                  type="button"
                  className="vrt-picker-item"
                  onClick={() => pick(c.id)}
                  onKeyDown={(e) => onItemKeyDown(e, idx)}
                  data-testid={"button-pick-community-" + c.id}
                >
                  <span className="vrt-picker-item-name">{c.name}</span>
                  {badgeFor?.(c.id)}
                </button>
              ))}
            </div>
          )}
        </div>

        <p className="vrt-picker-foot">
          Or pick one on the map on your <Link href="/" data-testid="link-picker-dashboard">Dashboard</Link>.
        </p>
      </div>
    </div>
  );
}
