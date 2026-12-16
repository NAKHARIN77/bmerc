import type { CreditWeights, WorkType } from "@bmerc/shared";
import type { Carrier, DeviceKind, JobPriority, JobStatus, PartSlot, Role } from "@bmerc/shared";

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role | null;
  isPlatformAdmin: boolean;
  companyId: string | null;
  teamId: string | null;
  siteIds: string[] | null;
  company: {
    id: string;
    name: string;
    status: "active" | "suspended" | "closed";
    subscription: { status: string; plan: { code: string; name: string } } | null;
  } | null;
  /** The user's team and its site (technicians, head technicians). */
  team: { name: string; site: string } | null;
  /** Sites linked to the user (site managers, stock keepers). */
  siteNames: string[];
  /** Credits per work type under the company's plan. */
  creditWeights: CreditWeights | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: Role | null;
  teamId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  status: "active" | "invited";
  team: { id: string; name: string; siteId: string } | null;
  siteIds: string[];
}

export interface Site {
  id: string;
  name: string;
  country: string | null;
  province: string | null;
  address: string | null;
  status: "setup" | "active" | "inactive";
  teams: Array<{ id: string; name: string; headUserId: string | null }>;
  partsStocked: number;
}

export interface Team {
  id: string;
  name: string;
  siteId: string;
  headUserId: string | null;
  site: { name: string };
  members: Array<{ id: string; fullName: string; role: Role | null; isActive: boolean; jobsOpen: number; jobsDone: number }>;
  jobsOpen: number;
  jobsDone: number;
}

export interface Usage {
  plan: { code: string; name: string } | null;
  users: { used: number; limit: number | null };
  sites: { used: number; limit: number | null };
  creditsThisMonth: { used: number; limit: number | null };
  /** Credits per work type, fixed when the plan was bought. */
  creditWeights: CreditWeights;
}

/** Where an order stands, read from its items. */
export type OrderStatus = "in_progress" | "ready" | "returned";
export type RepairInvoiceStatus = "unpaid" | "partial" | "paid" | "void";
/** The short invoice facts shown on orders and jobs. */
export interface InvoiceBrief {
  id: string;
  number: string;
  status: RepairInvoiceStatus;
  currency: string;
  totalCents: number;
  paidCents: number;
}

/** One row of GET /orders: what a customer sent in at one time. */
export interface OrderRow {
  id: string;
  number: string;
  receivedAt: string;
  status: OrderStatus;
  customer: { id: string; name: string };
  site: { id: string; name: string };
  /** How many items are in the order, and how many of them are off the bench (passed QC, cannot repair or returned). */
  items: number;
  finished: number;
  models: string[];
  /** Null for head technicians, and when the order is not billed yet. */
  invoice: InvoiceBrief | null;
}

export interface OrderSummary {
  total: number;
  inProgress: number;
  ready: number;
  returned: number;
  unpaid: number;
}

/** One device in an order. It is a job of its own on the bench. */
/** Something received with an item besides the device itself (owner's request 2026-12-11). */
export interface Accessory {
  name: string;
  qty: number;
}

export interface OrderItem {
  id: string;
  number: string;
  status: JobStatus;
  priority: JobPriority;
  reportedFault: string | null;
  /** What came in with the device: box, power cord, cables. Empty when nothing did. */
  accessories: Accessory[];
  unrepairableReason: string | null;
  receivedAt: string;
  qcPassedAt: string | null;
  dispatchedAt: string | null;
  device: { id: string; kind: DeviceKind; model: string; serialNo: string; qrCode: string | null };
  assignee: { id: string; fullName: string } | null;
  parts: Array<{ id: string; qty: number; part: { name: string; sku: string } }>;
  /** False when the item is outside what this user may open (another team's job). */
  canOpen: boolean;
  canReturn: boolean;
  /** What the current invoice charges for this item, before tax. Null when it is not on the invoice. */
  billedCents: number | null;
}

/** GET /orders/:id */
export interface OrderDetail {
  id: string;
  number: string;
  note: string | null;
  receivedAt: string;
  createdBy: string | null;
  status: OrderStatus;
  customer: { id: string; name: string; contactName: string | null; email: string | null; phone: string | null; country: string | null } & ShippingAddress;
  site: { id: string; name: string; address: string | null; province: string | null; country: string | null; company: { name: string; legalName: string | null } };
  items: OrderItem[];
  invoice: InvoiceBrief | null;
  voidedInvoices: InvoiceBrief[];
  can: { addItem: boolean; bill: boolean; editNote: boolean };
  /** The customer's tracking page (no login) and where its emails go. */
  tracking: { url: string; email: string | null };
  /** Every time items went back to the customer, newest first. */
  shipments: Shipment[];
}

/** One parcel (or pickup) taking items of an order back to the customer. */
export interface Shipment {
  id: string;
  /** Null on returns made before shipments were recorded. */
  carrier: Carrier | null;
  trackingNo: string | null;
  /** The delivery address on the day, one line per row. */
  address: string | null;
  boxes: number | null;
  note: string | null;
  shippedAt: string;
  sentBy: string | null;
  /** The carrier's own tracking page, when we know it. */
  trackUrl: string | null;
  jobIds: string[];
  canEdit: boolean;
}

export interface JobRow {
  id: string;
  number: string;
  /** The order this item came in with. */
  order: { id: string; number: string };
  status: JobStatus;
  priority: JobPriority;
  workType: WorkType;
  /** Credits taken when the job passed QC (0 before). */
  creditsCharged: number;
  reportedFault: string | null;
  /** What came in with the device: box, power cord, cables. Empty when nothing did. */
  accessories: Accessory[];
  workNote: string | null;
  receivedAt: string;
  updatedAt: string;
  device: { id: string; kind: DeviceKind; model: string; serialNo: string; qrCode: string | null };
  customer: { id: string; name: string };
  site: { id: string; name: string };
  assignee: { id: string; fullName: string } | null;
  qcPassedAt: string | null;
  tests: Array<{ passed: boolean; testedOn: string; workDone: string | null }>;
  qrPrintLogs: Array<{ printedAt: string }>;
}

export type TestItem = "hb1" | "hb2" | "hb3" | "ctrl" | "psu" | "fan";
/** absent: the part is not in this device, so it is left out of the QC decision. */
export type TestValue = "pass" | "fail" | "not_tested" | "absent";

export interface JobDetail extends Omit<JobRow, "tests" | "qrPrintLogs"> {
  /** Until QC: the work type the job would be charged as now, from what is recorded on it. Null once charged or closed. */
  workEvidence: { workType: JobRow["workType"]; reason: string } | null;
  unrepairableReason: string | null;
  qcPassedAt: string | null;
  dispatchedAt: string | null;
  device: JobRow["device"] & { hashrateTh: string | number | null; qrCode: string | null; minerModel: MinerModel | null };
  /** The address lines are null for technicians and stock keepers. */
  customer: { id: string; name: string; contactName: string | null; email: string | null; phone: string | null } & ShippingAddress;
  events: Array<{ id: string; fromStatus: JobStatus | null; toStatus: JobStatus; actorId: string | null; by: string | null; note: string | null; createdAt: string }>;
  can: { assign: boolean; work: boolean; dispatch: boolean; parts: boolean; requestParts: boolean; bill: boolean; accessories: boolean };
  /** The order this item came in with, and how many items it holds. */
  order: { id: string; number: string; items: number };
  /** The order's invoice. Null when not billed yet, and for people who do not bill. */
  invoice: InvoiceBrief | null;
  tests: Array<{ id: string; testedOn: string; testedBy: string | null; workDone: string | null; results: Record<TestItem, TestValue>; passed: boolean; createdAt: string }>;
  qrPrintLogs: Array<{ id: string; by: string | null; copies: number; printedAt: string }>;
  /** chipMap: chips a chip map took from stock; they go back only by clearing them on the map. */
  parts: Array<{ id: string; qty: number; part: { id: string; name: string; sku: string; unit: string }; chipMap: { id: string; label: string } | null }>;
  components: Array<{ id: string; component: string; serialNo: string | null; replacementSerialNo: string | null; workDone: string | null; result: "repaired" | "replaced" | "unchanged" }>;
  chipMaps: ChipMap[];
}

export interface JobSummary {
  total: number;
  open: number;
  byStatus: Record<JobStatus, number>;
}

export interface CustomerSummary {
  customers: number;
  devicesIn: number;
  openJobs: number;
  countries: string[];
}

export interface CustomerRow {
  id: string;
  name: string;
  country: string | null;
  /** Only for admins and site managers. */
  email?: string | null;
  /** Only for admins and site managers. */
  phone?: string | null;
  devices: number;
  openJobs: number;
}

export interface CustomerDetail extends ShippingAddress {
  id: string;
  /** The customer's tracking link, one for all their orders. Null until they have an order. */
  trackingUrl?: string | null;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  country: string | null;
  createdAt: string;
  devices: Array<{ id: string; kind: DeviceKind; model: string; serialNo: string; qrCode: string | null }>;
}

/** Where repaired devices go back to. Every line is optional. */
export interface ShippingAddress {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  province: string | null;
  postalCode: string | null;
  country: string | null;
}

export interface PartRow {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  /** Miner models it fits; empty = any model. */
  modelIds: string[];
  unit: string;
  minQty: number;
  isActive: boolean;
  totalQty: number;
  belowMin: boolean;
}

export interface PartDetail extends Omit<PartRow, "totalQty" | "belowMin"> {
  stock: Array<{ site: { id: string; name: string }; qty: number; belowMin: boolean }>;
  movements: Array<{ id: string; type: "in" | "out" | "adjust"; qty: number; reason: string | null; createdAt: string; by: string | null; site: { name: string }; job: { id: string; number: string } | null }>;
}

export interface Assignee {
  id: string;
  fullName: string;
  role: Role | null;
  teamId: string | null;
  team: string | null;
  /** Jobs this technician holds that have not reached QC. */
  openJobs: number;
}

export interface Technician {
  id: string;
  fullName: string;
  role: Role | null;
  team: { id: string; name: string };
  site: { id: string; name: string };
  openJobs: number;
  atQc: number;
}

export type StockLevel = "ok" | "low" | "out";

export interface StockRow {
  qty: number;
  level: StockLevel;
  site: { id: string; name: string };
  part: { id: string; name: string; sku: string; unit: string; minQty: number; category: string | null; modelIds: string[] };
}

export interface StockPage extends Page<StockRow> {
  counts: { skus: number; low: number; out: number };
}

export type ComponentResult = "repaired" | "replaced" | "unchanged";

export interface DeviceMatch {
  id: string;
  kind: DeviceKind;
  model: string;
  serialNo: string;
  qrCode: string | null;
  customer: { id: string; name: string };
  matchedBoard: string | null;
  jobs: Array<{
    id: string;
    number: string;
    status: JobStatus;
    receivedAt: string;
    reportedFault: string | null;
    parts: Array<{ qty: number; part: { name: string } }>;
    invoice: { totalCents: number; paidCents: number; currency: string; status: "unpaid" | "partial" | "paid" | "void" } | null;
  }>;
}

export interface DeviceHistory extends Omit<DeviceMatch, "matchedBoard" | "jobs">, PartHistory {
  hashrateTh: string | number | null;
  createdAt: string;
  jobs: Array<{
    id: string;
    number: string;
    status: JobStatus;
    reportedFault: string | null;
    workNote: string | null;
    unrepairableReason: string | null;
    receivedAt: string;
    qcPassedAt: string | null;
    dispatchedAt: string | null;
    site: { name: string };
    assignee: { fullName: string } | null;
    components: Array<{ id: string; component: string; serialNo: string | null; replacementSerialNo: string | null; workDone: string | null; result: ComponentResult }>;
    parts: Array<{ id: string; qty: number; part: { name: string; sku: string } }>;
    /** Empty for stock keepers. */
    photos: JobPhoto[];
  }>;
}

export type PhotoKind = "received" | "damage" | "in_progress" | "repaired" | "packed";
/** A repair photo (GET /jobs/:id/photos, device history). `url` is the API address of the picture. */
export interface JobPhoto {
  id: string;
  kind: PhotoKind;
  component: string | null;
  caption: string | null;
  sizeBytes: number;
  createdAt: string;
  url: string;
  by: string | null;
  canDelete: boolean;
}

/** A customer who sent devices to one site, with what they sent there (GET /sites/:id/customers). */
export interface SiteCustomer {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  country: string | null;
  devices: number;
  openJobs: number;
  lastReceivedAt: string;
  jobs: Array<{
    id: string;
    number: string;
    status: JobStatus;
    reportedFault: string | null;
    receivedAt: string;
    dispatchedAt: string | null;
    device: { id: string; kind: DeviceKind; model: string; serialNo: string; qrCode: string | null };
  }>;
}

/** Repair invoice from the company to its customer: one per order (GET /job-invoices/:id). */
export interface RepairInvoice {
  id: string;
  number: string;
  currency: string;
  taxRateBps: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  paidCents: number;
  status: "unpaid" | "partial" | "paid" | "void";
  issuedAt: string;
  dueAt: string | null;
  note: string | null;
  /** jobId: the item in the order this line is for; null = a charge for the whole order. */
  lines: Array<{ id: string; kind: "labor" | "part" | "other"; description: string; qty: number; unitPriceCents: number; amountCents: number; jobId: string | null; jobPartId: string | null }>;
  payments: Array<{ id: string; method: "bank_transfer" | "cash" | "other"; amountCents: number; paidAt: string; reference: string | null; status: string }>;
  order: {
    id: string;
    number: string;
    receivedAt: string;
    site: { name: string; address: string | null };
    customer: { name: string; contactName: string | null; email: string | null; phone: string | null };
  };
  /** Every item in the order, billed or not. */
  items: Array<{ id: string; number: string; status: JobStatus; device: { model: string; serialNo: string } }>;
  company: { name: string; legalName: string | null; taxId: string | null; billingAddress: string | null };
}

/** A miner model with its hashboards and chips (platform reference list). */
export interface MinerModel {
  id: string;
  brand: string;
  name: string;
  hashboards: number;
  chipModel: string | null;
  chipsPerBoard: number | null;
  /** Number from the list endpoints; the job detail sends the database decimal as a string. */
  hashrateTh: number | string | null;
  notes: string | null;
  sourceUrl: string | null;
  /** The platform owner checked the numbers. */
  verified: boolean;
  isActive: boolean;
  /** Company list only: true for a model this company added itself (the rest is the shared BMERC list). */
  own?: boolean;
}

/** A technician's request for parts, decided by the stock keeper or a lead. */
/** An answer to one of the user's own part requests that they have not seen yet. */
export interface PartRequestNews {
  id: string;
  qty: number;
  status: "approved" | "rejected";
  decidedAt: string;
  decisionNote: string | null;
  decidedBy: string | null;
  part: { name: string; unit: string };
  job: { id: string; number: string };
}

export interface PartRequest {
  id: string;
  qty: number;
  note: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  part: { id: string; name: string; sku: string; unit: string };
  job: { id: string; number: string; status: JobStatus; assigneeId: string | null; device: { model: string } };
  site: { id: string; name: string };
  requestedBy: string | null;
  decidedBy: string | null;
  /** Now in stock at the job's site. */
  inStock: number;
  canDecide: boolean;
  canCancel: boolean;
}

/** Chip state on a chip map. A chip with no entry is OK. */
export type ChipState = "bad" | "replaced" | "suspect";

/** Hashboard layout from the TAAS board design catalog (copied onto the chip map when it is created). */
export interface BoardLayout {
  grid: { cols: number; rows: number };
  chips: Array<{ num: number; col: number; row: number }>;
  tempSensors: Array<{ index: number; col: number; row: number; type: string | null; chipNum: number | null }>;
  asicModel?: string | null;
  manufacturer?: string | null;
}

export interface ChipMap {
  id: string;
  label: string;
  /** hb1 | hb2 | hb3 on a whole miner. */
  slot: PartSlot | null;
  /** The board's own record: set when the board is known, so its serial is not typed on the map. */
  boardDeviceId: string | null;
  boardSerialNo: string | null;
  taasDesignId: string;
  designVersion: number;
  designName: string;
  layout: BoardLayout;
  chipStatus: Record<string, ChipState>;
  /** The spare chip replaced chips are taken from stock as. Null: not taken from stock. */
  chipPart: { id: string; name: string; sku: string } | null;
  note: string | null;
  updatedAt: string;
}

/** A spare chip in the catalog, with how many are left at the job's site (GET /jobs/:id/chip-parts). */
export interface ChipPart {
  id: string;
  sku: string;
  name: string;
  left: number;
  /** Listed for this miner model. */
  fits: boolean;
}

export interface BoardDesignSummary {
  id: string;
  name: string;
  manufacturer: string | null;
  asicModel: string | null;
  chipCount: number;
  tempSensorCount: number;
  version: number;
}

/** A wallet companies can pay plan invoices into by hand (set by the platform owner). */
/** The bank account companies may wire plan payments to (set by the platform owner). */
export interface BankAccount {
  id: string;
  accountName: string;
  bankName: string;
  accountNumber: string;
  swift: string;
  bankAddress: string | null;
  note: string | null;
  isActive: boolean;
}

export interface CryptoWallet {
  id: string;
  coin: string;
  network: string;
  address: string;
  note: string | null;
  isActive: boolean;
  sortOrder: number;
}

/** GET /track/:token, the customer's tracking page (no login). Only what the customer may see. */
export interface TrackingPage {
  company: string;
  contactEmail: string | null;
  customer: string;
  /** customer: every recent order of the customer (one link per customer); order: an older link for one order. */
  scope: "customer" | "order";
  /** Orders sent back longer ago than this are not shown on a customer link. */
  recentDays: number;
  orders: TrackingOrder[];
}

export interface TrackingOrder {
  number: string;
  receivedAt: string;
  site: { name: string; address: string | null; province: string | null; country: string | null };
  items: Array<{
    number: string;
    kind: DeviceKind;
    model: string;
    serialNo: string;
    status: JobStatus;
    stage: string;
    result: "repaired" | "rejected" | null;
    reason: string | null;
    dates: { received: string; repairing: string | null; finished: string | null; returned: string | null };
    /** How it went back. Null until it is sent. */
    shipment: { carrier: string | null; trackingNo: string | null; trackUrl: string | null } | null;
  }>;
}

/** GET /boards/history: how often a board (by serial number) was repaired here and how many chips were replaced. */
/** How a part was involved in a repair (part-history.ts in the API). */
export type PartRole = "sent_in" | "worked_on" | "fitted" | "taken_out" | "present";

/** One repair in a part's history, in full. */
export interface PartRepair {
  jobId: string;
  number: string;
  order: string;
  status: JobStatus;
  workType: WorkType | null;
  canOpen: boolean;
  role: PartRole;
  /** Sent in or worked on: counts as a repair of this part. */
  counts: boolean;
  /** The miner's slot the part was in, when the job was on the miner. */
  slot: PartSlot | null;
  /** The job's device: the part itself, or the miner it was inside. */
  device: { id: string; kind: DeviceKind; model: string; serialNo: string };
  site: string;
  technician: string | null;
  receivedAt: string;
  startedAt: string | null;
  qcPassedAt: string | null;
  dispatchedAt: string | null;
  reportedFault: string | null;
  workNote: string | null;
  rejectReason: string | null;
  chipsReplaced: number;
  maps: Array<{
    id: string;
    label: string;
    slot: PartSlot | null;
    boardSerialNo: string | null;
    designId: string;
    designName: string;
    layout: BoardLayout;
    chipStatus: Record<string, ChipState>;
    note: string | null;
    updatedAt: string;
    replaced: number[];
    bad: number[];
    suspect: number[];
  }>;
  components: Array<{ id: string; component: string; serialNo: string | null; replacementSerialNo: string | null; workDone: string | null; result: ComponentResult }>;
  tests: Array<{ id: string; testedOn: string; testedBy: string | null; workDone: string | null; results: Partial<Record<TestItem, TestValue>>; passed: boolean }>;
  parts: Array<{ id: string; qty: number; part: { name: string; sku: string } }>;
  /** On a miner job the stock parts were for the whole machine, not only this part. */
  partsForWholeMiner: boolean;
  /** Empty for stock keepers. */
  photos: JobPhoto[];
  events: Array<{ id: string; fromStatus: JobStatus | null; toStatus: JobStatus; by: string | null; note: string | null; createdAt: string }>;
}

/** Repair history of anything with a serial (GET /boards/history, GET /devices/:id/history). */
export interface PartHistory {
  repairs: number;
  chipsReplaced: number;
  /** Distinct chip positions replaced. */
  positions: number;
  lastAt: string | null;
  daysSinceLast: number | null;
  /** True when repairs or chips replaced reach the company's limits (Company settings). */
  warn: boolean;
  limits: { repairs: number; chips: number };
  /** Newest first. Includes jobs where the part was only inside the miner (`counts` false). */
  history: PartRepair[];
  /** A part: the miners it has been in, newest first. `to` is null while it is still inside. */
  fittedIn: Array<{ minerId: string; minerModel: string; minerSerial: string; slot: PartSlot; from: string; to: string | null }>;
  /** A whole miner: what has been inside it, now (`to` null) and before. */
  parts: Array<{ slot: PartSlot; id: string; kind: DeviceKind; model: string; serialNo: string; since: string; to: string | null }>;
}

export interface BoardHistory extends PartHistory {
  serial: string;
  devices: Array<{ id: string; kind: DeviceKind; model: string; serialNo: string; qrCode: string | null; customer: { id: string; name: string } }>;
}
