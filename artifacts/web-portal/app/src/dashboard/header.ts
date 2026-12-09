import { roleLabel } from "@workspace/roles";
import type { IconName } from "../shell/icons";
import type { DashboardPerson, DashboardScope } from "./types";

export interface DashboardHeaderInput {
  role: string;
  scope: DashboardScope;
  person: DashboardPerson;
  propertyCount: number;
}

export interface DashboardHeaderModel {
  icon: IconName;
  kicker?: string;
  title: string;
  tag?: string;
  tagCaps?: boolean;
  person?: string;
  sub?: string;
  subTag?: string;
  readOnly: boolean;
}

function pluralProperties(count: number): string {
  return count === 1 ? "1 property" : `${count} properties`;
}

export function dashboardHeader(input: DashboardHeaderInput): DashboardHeaderModel {
  const { role, scope, person, propertyCount } = input;
  const label = roleLabel(role);
  const labelUpper = label.toUpperCase();
  const readOnly = role === "hoa_member";

  if (scope.kind === "property") {
    return {
      icon: "home",
      title: scope.name,
      tag: labelUpper,
      tagCaps: true,
      person: person.name,
      sub:
        role === "contractor"
          ? `Here is your day at ${scope.name}.`
          : `Here is what is happening at ${scope.name}.`,
      readOnly,
    };
  }

  if (role === "admin") {
    return {
      icon: "grid",
      kicker: labelUpper,
      title: "VRTSync platform",
      person: person.name,
      subTag: pluralProperties(propertyCount),
      readOnly: false,
    };
  }

  const company = person.company?.trim() || null;
  const kicker = company ? `${labelUpper} · ${company}` : labelUpper;

  if (role === "property_manager" || role === "contractor_manager") {
    const count = person.assignedCount ?? propertyCount;
    return {
      icon: "grid",
      kicker,
      title: person.name,
      subTag: `${pluralProperties(count)} assigned to you`,
      readOnly: false,
    };
  }

  if (role === "contractor") {
    return {
      icon: "grid",
      kicker,
      title: person.name,
      subTag: pluralProperties(propertyCount),
      readOnly: false,
    };
  }

  return {
    icon: "grid",
    kicker,
    title: person.name,
    subTag: pluralProperties(propertyCount),
    readOnly,
  };
}
