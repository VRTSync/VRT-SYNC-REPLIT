import * as storage from "../storage";
import { isContractorSide, isHoaRole } from "../auth";

// Target-account validation, not caller authorization.
export { isHoaRole as targetHasHoaRole };

export async function checkHoaLimits(communityId: string, role: string, excludeUserId?: string): Promise<string | null> {
  const count = await storage.getHoaUserCountByCommunity(communityId, role, excludeUserId);
  if (role === 'hoa_admin' && count >= 1) {
    return 'This community already has an HOA Admin (limit: 1)';
  }
  if (role === 'hoa_member') {
    const limit = await storage.getBoardMemberLimit(communityId);
    if (count >= limit) return `This community already has ${limit} Board Members (limit: ${limit})`;
  }
  return null;
}

/** Return the specified public validation error without changing access rules. */
export async function companySelectionError(role: string, companyId: unknown): Promise<string | null> {
  if (role === "contractor_manager" && !companyId) return "Account managers must have a contractor company";
  if (companyId === undefined || companyId === null) return null;
  if (!isContractorSide(role) && role !== "property_manager") return "Only contractors and property managers can have a company";
  if (typeof companyId !== "string" || !companyId) return "Company not found";
  const company = await storage.getCompanyById(companyId);
  if (!company?.isActive) return "Company not found";
  if (company.kind !== (isContractorSide(role) ? "contractor" : "management_company")) return "Company type does not match the user's role";
  return null;
}

export function companyUniqueConflict(error: any): boolean {
  return error?.code === "23505" || error?.cause?.code === "23505";
}

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password12",
  "password123",
  "password1234",
  "passwordpassword",
  "passw0rd",
  "123456789012",
  "qwertyuiop12",
  "qwertyuiop",
  "letmein12345",
  "welcome12345",
  "changeme1234",
  "admin1234567",
  "vrtsync",
  "vrtsync12345",
  "vrtsync2026",
  "highplains12",
]);

export const EMAIL_USERNAME_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PROPERTY_ASSIGNABLE_ROLES = new Set([
  "contractor",
  "contractor_manager",
  "property_manager",
]);

export function passwordProblem(password: unknown, username?: string): string | null {
  if (typeof password !== "string" || password.length < 12 || password.length > 200) {
    return "Password must be at least 12 characters.";
  }
  const lower = password.toLowerCase();
  if (username && lower === username.trim().toLowerCase()) {
    return "Password can't be the same as the email or username.";
  }
  if (COMMON_PASSWORDS.has(lower) || new Set(Array.from(password)).size === 1) {
    return "That password is too common. Choose another.";
  }
  return null;
}

export function normalizeEmailUsername(username: unknown): string | null {
  if (typeof username !== "string") return null;
  const trimmed = username.trim().toLowerCase();
  if (!EMAIL_USERNAME_RE.test(trimmed)) return null;
  return trimmed;
}
