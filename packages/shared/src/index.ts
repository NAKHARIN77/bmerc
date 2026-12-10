// Types and constants shared by api and web. Keep in sync with apps/api/prisma/schema.prisma.
export const JOB_STATUSES = ['todo', 'in_repair', 'waiting_parts', 'unrepairable', 'qc_passed', 'dispatched'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const ROLES = ['company_admin', 'site_manager', 'head_technician', 'technician', 'stock_keeper'] as const;
export type Role = (typeof ROLES)[number];

/** Roles linked to one or more sites (user_sites). */
export const SITE_ROLES: readonly Role[] = ['site_manager', 'stock_keeper'];
/** Roles that belong to a team; they see their team's site. */
export const TEAM_ROLES: readonly Role[] = ['head_technician', 'technician'];

export const ROLE_LABEL: Record<Role, string> = {
  company_admin: 'Company Admin',
  site_manager: 'Site Manager',
  head_technician: 'Head Technician',
  technician: 'Technician',
  stock_keeper: 'Stock Keeper',
};

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  // Same names as the columns of the technician board, so a status reads the same on every page.
  todo: 'In',
  in_repair: 'In repair',
  waiting_parts: 'Waiting for Parts',
  unrepairable: 'Reject',
  qc_passed: 'Completed / QC',
  dispatched: 'Returned to customer',
};

export const DEVICE_KINDS = ['miner', 'hashboard', 'control_board', 'psu', 'other'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const DEVICE_KIND_LABEL: Record<DeviceKind, string> = {
  miner: 'Whole miner',
  hashboard: 'Hashboard',
  control_board: 'Control board',
  psu: 'PSU',
  other: 'Other',
};

// Parts inside a whole miner (owner's feedback 2026-12-09, items 3 and 4). Same list as apps/api/src/jobs/assembly.ts.
export const PART_SLOTS = ['hb1', 'hb2', 'hb3', 'ctrl', 'psu'] as const;
export type PartSlot = (typeof PART_SLOTS)[number];
export const PART_SLOT_LABEL: Record<PartSlot, string> = { hb1: 'Hashboard 1', hb2: 'Hashboard 2', hb3: 'Hashboard 3', ctrl: 'Control board', psu: 'PSU' };

// How finished items go back to the customer (owner's feedback 2026-12-09, items 1 and 5).
// Same list as apps/api/src/jobs/shipping.ts.
export const CARRIERS = ['dhl', 'fedex', 'ups', 'thailand_post', 'pickup', 'other'] as const;
export type Carrier = (typeof CARRIERS)[number];
export const CARRIER_LABEL: Record<Carrier, string> = {
  dhl: 'DHL',
  fedex: 'FedEx',
  ups: 'UPS',
  thailand_post: 'Thailand Post',
  pickup: 'Picked up by the customer',
  other: 'Other',
};

// Credits (decided 2026-11-24): the plan quota counts credits, weighted by the kind of work.
export const WORK_TYPES = ['inspection', 'chip_replacement', 'board_repair'] as const;
export type WorkType = (typeof WORK_TYPES)[number];
export const WORK_TYPE_LABEL: Record<WorkType, string> = {
  inspection: 'Inspection',
  chip_replacement: 'Chip replacement',
  board_repair: 'Board repair',
};
export type CreditWeights = Record<WorkType, number>;
/** Default weights for new plans. A company keeps the weights of the plan it bought. */
export const DEFAULT_CREDIT_WEIGHTS: CreditWeights = { inspection: 1, chip_replacement: 3, board_repair: 5 };

export const JOB_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type JobPriority = (typeof JOB_PRIORITIES)[number];

export const SITE_STATUSES = ['setup', 'active', 'inactive'] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const SITE_STATUS_LABEL: Record<SiteStatus, string> = { setup: 'Setup', active: 'Active', inactive: 'Inactive' };

export { COUNTRIES } from './countries';
import { COUNTRIES } from './countries';

let countryList: { code: string; name: string }[] | null = null;

/** Every country, sorted by English name. A fixed list, so server and browser render the same names. */
export function countries(): { code: string; name: string }[] {
  countryList ??= COUNTRIES.map(([code, name]) => ({ code, name }));
  return countryList;
}

export const isCountry = (code: string) => COUNTRIES.some(([c]) => c === code);
export const isCurrency = (code: string) => Intl.supportedValuesOf('currency').includes(code);

/** Plan prices are one USD price for every country (decided 2026-11-23). */
export const PLAN_CURRENCY = 'USD';

/** Suggested repair-invoice currency for a new company; the admin can change it in Company settings. */
const LOCAL_CURRENCY: Record<string, string> = {
  TH: 'THB', VN: 'VND', MY: 'MYR', SG: 'SGD', ID: 'IDR', PH: 'PHP', LA: 'LAK', KH: 'KHR', MM: 'MMK',
  CN: 'CNY', HK: 'HKD', TW: 'TWD', JP: 'JPY', KR: 'KRW', IN: 'INR', AU: 'AUD', GB: 'GBP', US: 'USD',
  CA: 'CAD', RU: 'RUB', KZ: 'KZT', AE: 'AED',
};
export const defaultCurrency = (country: string | null | undefined) => (country && LOCAL_CURRENCY[country]) || 'USD';

/** Tax rates are stored in basis points: 700 = 7%. */
export const fmtTaxRate = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;

// Plan payments in crypto (owner's decision 2026-12-02): USDT only, by hand, into one wallet the platform owner sets.
// The plan's US dollar price is paid as the same number of USDT.
export const USDT_NETWORKS = ['TRC20 (Tron)', 'BEP20 (BNB Smart Chain)', 'ERC20 (Ethereum)', 'Solana', 'Polygon', 'TON'] as const;
export type UsdtNetwork = (typeof USDT_NETWORKS)[number];
