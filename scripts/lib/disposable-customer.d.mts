/**
 * Type declarations for `disposable-customer.mjs` — a storefront customer created for one test case
 * and deleted after it. The implementation stays plain ESM JS (the CLI and seeders import it); this
 * file gives TS consumers (regression/lib/fixtures.ts) real types. Same pattern as
 * `loyalty-ephemeral-account.d.mts`.
 */
import type { ApiFn } from "./loyalty-ephemeral-account.mjs";

export type DisposableKind = "personal" | "orgMember" | "multiOrg";
export type DisposablePin = "a" | "b" | "none";

export interface DisposableOrganization {
  slot: "org" | "a" | "b";
  id: string;
  name: string;
  createdHere: boolean;
  role: string | null;
  roleId: string | null;
  membershipId: string | null;
  status: string | null;
  isLocked: boolean | null;
}

export interface DisposableCustomerRecord {
  kind: DisposableKind;
  email: string;
  userId: string;
  /** The CONTACT id (what xAPI lockOrganizationContact takes as memberId). */
  memberId: string;
  storeId: string;
  currentOrganizationId: string | null;
  organizations?: DisposableOrganization[];
  // orgMember
  organizationId?: string;
  organizationName?: string;
  joinedExistingOrg?: boolean;
  membershipId?: string | null;
  role?: string | null;
  blocked?: boolean;
  // multiOrg
  organizationIds?: string[];
  pin?: DisposablePin;
  orgAId?: string;
  orgAName?: string;
  orgARole?: string | null;
  orgAMembershipId?: string | null;
  orgBId?: string;
  orgBName?: string;
  orgBRole?: string | null;
  orgBMembershipId?: string | null;
}

export interface DisposableCreateOptions {
  kind?: DisposableKind;
  storeId: string;
  /** orgMember: join this existing organization (id or exact name) instead of creating one. */
  org?: string | null;
  /** orgMember: membership role key (maintainer | employee | purchasing-agent) or roles.csv role_id. */
  role?: string | null;
  /** orgMember: lock the membership after creating it. */
  blocked?: boolean;
  roleA?: string | null;
  roleB?: string | null;
  pin?: DisposablePin;
}

export declare const DISPOSABLE_PREFIX: string;
export declare const KINDS: DisposableKind[];
export declare const PINS: DisposablePin[];
export declare const ROLE_KEYS: Record<string, string>;

export declare function handleSuffix(email: string): string | null;
export declare function ownsOrganization(email: string, orgName: string): boolean;

export declare function createDisposableCustomer(
  api: ApiFn,
  opts: DisposableCreateOptions,
): Promise<DisposableCustomerRecord>;

export declare function deleteDisposableCustomer(
  api: ApiFn,
  customer: Pick<DisposableCustomerRecord, "email"> &
    Partial<Pick<DisposableCustomerRecord, "memberId" | "organizationId" | "organizationIds">>,
): Promise<{ deleted: boolean; email: string; organizationIds: string[]; keptOrganizationIds: string[] }>;

export declare function sweepDisposableCustomers(
  api: ApiFn,
  opts?: { maxAgeHours?: number; dryRun?: boolean; log?: (msg: string) => void; now?: Date },
): Promise<{ removed: number; spared: number; orgsRemoved: number; orgsSpared: number }>;
