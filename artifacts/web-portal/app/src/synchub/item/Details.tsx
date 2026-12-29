import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Section } from "../../ui/Section";
import { isStaff, useMe } from "../../session";
import { PlaceFix } from "../../place/PlaceQueue";
import { filePath, type HubItem } from "../api";
import { CATEGORY_LABEL, KIND_LABEL, type Kind, type Category, dollars, itemDate, eventTime } from "../model";
export function Details({ item: i }: { item: HubItem }) {
  const p = i.price,
    a = i.approval,
    parent = i.followUpOf;
  const staff = isStaff(useMe().data?.user.role ?? "");
  const [placing, setPlacing] = useState(false);
  const [said, say] = useState("");
  const finished = i.status.key === "completed" || i.status.key === "work_done";
  // Nothing to say, nothing shown.
  const field = (name: string, value?: ReactNode) =>
    value ? (
      <div>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ) : null;
  return (
    <Section title="Details" icon="file" tone="navy" data-testid="details">
      <dl className="ib-fields">
        {field("Property", i.communityName)}
        {field("Type", KIND_LABEL[i.type as Kind])}
        {field("Category", CATEGORY_LABEL[i.category as Category])}
        {field("Contractor", i.contractor?.name)}
        {field("Crew", i.crew?.label)}
        {field("Planned date", itemDate(i.plannedDate))}
        {!i.instructions && (
          <>
            {field(
              "Price",
              p && (
                <>
                  {dollars(p.cents)}{" "}
                  {p.quotePdf && (
                    <a
                      data-testid="quote-link"
                      href={filePath(p.quotePdf.fileId)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Quote PDF
                    </a>
                  )}
                </>
              ),
            )}
            {field(
              "Approval",
              a
                ? `Approved by ${a.by} ${itemDate(a.at)}`
                : p
                  ? p.overLimit
                    ? "HOA Admin approves"
                    : `Property Manager approves up to ${dollars(p.limitCents)}`
                  : null,
            )}
            {field("Approval limit", p && (p.limitCents ? dollars(p.limitCents) : "HOA Admin approves every price"))}
            {i.completion?.invoicePdf &&
              field(
                "Final invoice",
                <a
                  data-testid="invoice-link"
                  href={filePath(i.completion.invoicePdf.fileId)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Invoice PDF
                </a>,
              )}
          </>
        )}
        {finished &&
          field(
            "Where",
            <>
              {i.place?.whole ? "Whole property" : i.place?.items.map((x) => x.name).join(", ") || i.asset?.name || (staff ? "Not on the map yet" : "VRTSync is adding this to the map")}
              {staff && (
                <button type="button" className="linkbtn" onClick={() => setPlacing(true)} data-testid="change-place">
                  Change
                </button>
              )}
            </>,
          )}
        {field("Sent by", i.createdBy.name)}
        {field("Sent", eventTime(i.createdAt))}
        {field("Number", "#" + i.number)}
        {parent &&
          field(
            "Follow-up of",
            <Link data-testid="follow-up-link" href={"/synchub/items/" + encodeURIComponent(parent.id)}>
              #{parent.number}
            </Link>,
          )}
      </dl>
      {placing && <PlaceFix kind="work_order" id={i.id} close={() => setPlacing(false)} toast={say} />}
      {said && <div className="aw-toast" role="status">{said}</div>}
    </Section>
  );
}
