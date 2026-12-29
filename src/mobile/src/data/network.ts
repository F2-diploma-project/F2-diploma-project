/**
 * Мережа закладів (PRD 7) — `/v1/network/*` для власника мережі й `/v1/platform/networks/*` для оператора
 * (`docs/api/openapi.yaml`, схеми `OwnerNetwork`, `NetworkSummary`, `NetworkSalesJournal`, `NetworkDetail`).
 */
import type { AnalyticsPeriod, SalesJournal, SalesQuery } from './analytics';
import type { ClosingDiscount } from './closingDiscount';
import type { CreateCashierRequest, Staff } from './staff';

export type NetworkVenueStatus = 'active' | 'suspended';

export interface NetworkVenue {
  id: string;
  name: string;
  address: string;
  status: NetworkVenueStatus;
}

export interface OwnerNetwork {
  id: string;
  name: string;
  venues: NetworkVenue[];
}

export interface NetworkVenueFigures {
  venue_id: string;
  name: string;
  status: NetworkVenueStatus;
  recovered_revenue_minor: number;
  saved_items_count: number;
}

export interface NetworkSummary {
  period: AnalyticsPeriod;
  recovered_revenue_minor: number;
  saved_items_count: number;
  currency: 'UAH';
  generated_at: string;
  cached: boolean;
  /** Від більшого відновленого доходу. */
  venues: NetworkVenueFigures[];
}

export interface NetworkSalesQuery extends SalesQuery {
  venue_id?: string;
}

/** Що бачить і робить власник мережі. */
export interface NetworkService {
  network(): Promise<OwnerNetwork>;
  summary(period: AnalyticsPeriod): Promise<NetworkSummary>;
  sales(query: NetworkSalesQuery): Promise<SalesJournal>;
  exportCsv(from: string, to: string): Promise<string>;
  /** Правило точки-джерела записується в усі інші точки мережі; повертає, скільки точок змінено. */
  copyClosingDiscount(fromVenueId: string): Promise<{ updated_venues_count: number; rule: ClosingDiscount }>;
  /** Правило «Знижки до закриття» кожної точки — щоб показати його в списку джерел. */
  closingDiscounts(): Promise<{ venue_id: string; rule: ClosingDiscount }[]>;
}

export interface NetworkListItem {
  id: string;
  name: string;
  version: number;
  venues_count: number;
  owners_count: number;
  created_at: string;
}

export interface NetworkDetail {
  id: string;
  name: string;
  version: number;
  created_at: string;
  venues: NetworkVenue[];
  owners: NetworkOwner[];
}

/** Власник мережі — обліковий запис мережі, а не закладу. */
export type NetworkOwner = Omit<Staff, 'role'> & { role: 'owner' };

/** Вільний заклад, який оператор може додати до мережі. */
export interface FreeVenue {
  id: string;
  name: string;
  address: string;
}

export type NetworkErrorCode = 'VENUE_IN_OTHER_NETWORK' | 'LOGIN_TAKEN' | 'VERSION_CONFLICT' | 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'NETWORK';

export class NetworkError extends Error {
  constructor(public readonly code: NetworkErrorCode) {
    super(code);
  }
}

/** Мережі закладів для оператора платформи. */
export interface OperatorNetworkService {
  list(): Promise<NetworkListItem[]>;
  get(id: string): Promise<NetworkDetail>;
  create(name: string): Promise<NetworkDetail>;
  /** Заклади, що ще не належать жодній мережі. */
  freeVenues(): Promise<FreeVenue[]>;
  addVenue(networkId: string, venueId: string): Promise<NetworkDetail>;
  removeVenue(networkId: string, venueId: string): Promise<NetworkDetail>;
  addOwner(networkId: string, owner: CreateCashierRequest): Promise<NetworkOwner>;
  resetOwnerPassword(networkId: string, ownerId: string, password: string): Promise<void>;
  deactivateOwner(networkId: string, ownerId: string): Promise<NetworkOwner>;
}

export const NETWORK_NAME_MAX = 200;

/** Підпис кроків правила: «20:00 −30 % · 21:00 −50 %» або «Вимкнено». */
export function ruleLabel(rule: ClosingDiscount): string {
  if (!rule.enabled || rule.steps.length === 0) return 'Вимкнено';
  return rule.steps.map((step) => `${step.starts_at} −${step.percent} %`).join(' · ');
}
