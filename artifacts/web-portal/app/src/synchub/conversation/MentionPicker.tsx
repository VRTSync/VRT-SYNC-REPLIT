import type { Person } from "./messages";
export function MentionPicker({
  people,
  index,
  choose,
  loading,
  retry,
}: {
  people: Person[];
  index: number;
  choose: (p: Person) => void;
  loading: boolean;
  retry?: () => void;
}) {
  return (
    <div className="cv-picker" data-testid="mention-picker">
      {retry ? (
        <button onClick={retry} data-testid="retry-people">
          Couldn't load people. Try again
        </button>
      ) : loading ? (
        "Loading people…"
      ) : !people.length ? (
        "No matching people"
      ) : (
        people.map((p, n) => (
          <button
            className={index === n ? "chosen" : ""}
            key={p.userId}
            data-testid={"mention-" + p.userId}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(p)}
          >
            {p.name} <small>{p.tag}</small>
          </button>
        ))
      )}
    </div>
  );
}
