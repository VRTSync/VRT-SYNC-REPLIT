import { Icon } from "../../shell/icons";
import type { Lane } from "./messages";
export function LaneTabs({
  lanes,
  active,
  choose,
  who,
}: {
  lanes: Lane[];
  active: string;
  choose: (k: string) => void;
  who: string;
}) {
  const priv = active !== "everyone";
  return (
    <>
      <div className="cv-tabs" role="tablist" aria-label="Conversation lanes">
        {lanes.map((l) => (
          <button
            role="tab"
            aria-selected={active === l.key}
            key={l.key}
            data-testid={"lane-" + l.key}
            onClick={() => choose(l.key)}
          >
            {l.key !== "everyone" && <Icon name="lock" size={13} />}
            {l.label}
            {l.unread > 0 && <b>{l.unread}</b>}
          </button>
        ))}
      </div>
      <div data-testid="lane-who" className={"cv-who" + (priv ? " private" : "")}>
        <Icon name={priv ? "lock" : "eye"} size={14} />
        {who}
      </div>
    </>
  );
}
