import { Link } from "wouter";
import { Dates } from "./PlanDate";
import { AssignCrew } from "./AssignCrew";
import { Text, type Props } from "./Fields";
import { openAction } from "./register";
import { useCommunity } from "../../community";
export function Acknowledge(p: Props) {
  const { setActive } = useCommunity();
  return (
    <>
      {p.item.safety && <div className="danger">Safety issue</div>}
      {p.item.type === "service_request" || p.item.approval ? (
        <>
          <Dates {...p} />
          {p.crewOn && <AssignCrew {...p} />}
        </>
      ) : (
        <div className="warn">Add a date or crew after the price is approved.</div>
      )}
      {p.crewOn === false && (
        <Link
          className="linkbtn"
          href="/synchub?crew=request"
          data-testid="add-crew-features"
          onClick={() => {
            setActive(p.item.communityId);
            openAction(null);
          }}
        >
          Add crew features
        </Link>
      )}
      <Text p={p} label="Note to everyone (optional)" />
    </>
  );
}
