/** Мережа закладів на тестових даних (PRD 7): без сервера, у памʼяті. Не справжні заклади, люди й продажі. */
import type { SaleRecord, SalesJournal } from './analytics';
import type { ClosingDiscount } from './closingDiscount';
import {
  NetworkError,
  type FreeVenue,
  type NetworkDetail,
  type NetworkOwner,
  type NetworkService,
  type NetworkSummary,
  type NetworkVenue,
  type OperatorNetworkService,
} from './network';

const POINTS: NetworkVenue[] = [
  { id: 'point-podil', name: 'Пекарня «Хліб» — Поділ', address: 'вул. Сагайдачного, 12, Київ', status: 'active' },
  { id: 'point-pechersk', name: 'Пекарня «Хліб» — Печерськ', address: 'вул. Лютеранська, 3, Київ', status: 'active' },
  { id: 'point-obolon', name: 'Пекарня «Хліб» — Оболонь, біля станції метро «Мінська»', address: 'просп. Оболонський, 21, Київ', status: 'suspended' },
];

const FIGURES: Record<string, { week: [number, number]; month: [number, number] }> = {
  'point-podil': { week: [184_250, 61], month: [702_400, 233] },
  'point-pechersk': { week: [126_900, 44], month: [498_300, 170] },
  'point-obolon': { week: [0, 0], month: [88_000, 31] },
};

const SALES: { venue: string; lot: string; qty: number; price: number; minutesAgo: number; state: SaleRecord['state'] }[] = [
  { venue: 'point-podil', lot: 'Круасан з маслом', qty: 2, price: 4750, minutesAgo: 20, state: 'awaiting' },
  { venue: 'point-pechersk', lot: 'Набір «Сніданок»', qty: 1, price: 12900, minutesAgo: 45, state: 'redeemed' },
  { venue: 'point-podil', lot: 'Хліб житній', qty: 3, price: 3200, minutesAgo: 90, state: 'redeemed' },
  { venue: 'point-pechersk', lot: 'Еклер ванільний', qty: 4, price: 3900, minutesAgo: 150, state: 'not_picked_up' },
];

const RULES: Record<string, ClosingDiscount> = {
  'point-podil': { enabled: true, steps: [{ starts_at: '20:00', percent: 30 }, { starts_at: '21:00', percent: 50 }] },
  'point-pechersk': { enabled: false, steps: [] },
  'point-obolon': { enabled: true, steps: [{ starts_at: '19:30', percent: 20 }] },
};

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function createMockNetworkService({ delayMs = 300, fail = false, empty = false, now = () => new Date() }: { delayMs?: number; fail?: boolean; empty?: boolean; now?: () => Date } = {}): NetworkService {
  const points = empty ? [] : POINTS;
  const rules = { ...RULES };
  const wait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new NetworkError('NETWORK')) : resolve()), delayMs));
  const name = (id: string) => points.find((p) => p.id === id)?.name ?? '';

  return {
    async network() {
      await wait();
      return { id: 'network-khlib', name: 'Пекарні «Хліб»', venues: points };
    },
    async summary(period): Promise<NetworkSummary> {
      await wait();
      const key = period === 'month' ? 'month' : 'week';
      const venues = points
        .map((p) => ({ venue_id: p.id, name: p.name, status: p.status, recovered_revenue_minor: FIGURES[p.id]?.[key][0] ?? 0, saved_items_count: FIGURES[p.id]?.[key][1] ?? 0 }))
        .sort((a, b) => b.recovered_revenue_minor - a.recovered_revenue_minor);
      return {
        period,
        recovered_revenue_minor: venues.reduce((s, v) => s + v.recovered_revenue_minor, 0),
        saved_items_count: venues.reduce((s, v) => s + v.saved_items_count, 0),
        currency: 'UAH',
        generated_at: now().toISOString(),
        cached: false,
        venues,
      };
    },
    async sales({ from, to, state, venue_id }): Promise<SalesJournal> {
      await wait();
      const all = points.length === 0 ? [] : SALES.filter((s) => !venue_id || s.venue === venue_id);
      const records = all.map((s, index): SaleRecord & { venue_id: string; venue_name: string } => {
        const at = new Date(now().getTime() - s.minutesAgo * 60_000);
        return {
          order_id: `order-${String(index)}`,
          venue_id: s.venue,
          venue_name: name(s.venue),
          lot_name: s.lot,
          photo_url: null,
          quantity: s.qty,
          unit_price_minor: s.price,
          total_minor: s.qty * s.price,
          purchased_at: at.toISOString(),
          purchased_date: day(at),
          pickup_to: new Date(at.getTime() + 2 * 3_600_000).toISOString(),
          state: s.state,
          redeemed_at: s.state === 'redeemed' ? new Date(at.getTime() + 600_000).toISOString() : null,
          fiscal_receipt: null,
        };
      });
      const revenue = records.reduce((sum, r) => sum + r.total_minor, 0);
      const items = records.reduce((sum, r) => sum + r.quantity, 0);
      const days = records.length > 0 ? [{ date: day(now()), orders_count: records.length, items_count: items, revenue_minor: revenue }] : [];
      return {
        from,
        to,
        currency: 'UAH',
        totals: {
          orders_count: records.length,
          items_count: items,
          revenue_minor: revenue,
          redeemed_items_count: records.filter((r) => r.state === 'redeemed').reduce((sum, r) => sum + r.quantity, 0),
          not_picked_up_count: records.filter((r) => r.state === 'not_picked_up').length,
        },
        days,
        items: state ? records.filter((r) => r.state === state) : records,
        next_cursor: null,
      };
    },
    async exportCsv(from, to) {
      await wait();
      return `\uFEFFТочка;Дата;Час;Тип;Позиція;Кількість;Ціна, ₴;Сума, ₴;Видано;Сюрприз\r\n${points[0]?.name ?? ''};${from};12:00;Продаж;Круасан;2;47,50;95,00;так;ні\r\n${points[1]?.name ?? ''};${to};18:10;Продаж;Багет;1;32,00;32,00;ні;ні\r\n`;
    },
    async closingDiscounts() {
      await wait();
      return points.map((p) => ({ venue_id: p.id, rule: rules[p.id] ?? { enabled: false, steps: [] } }));
    },
    async copyClosingDiscount(fromVenueId) {
      await wait();
      const rule = rules[fromVenueId];
      if (!rule) throw new NetworkError('NOT_FOUND');
      const others = points.filter((p) => p.id !== fromVenueId);
      for (const p of others) rules[p.id] = rule;
      return { updated_venues_count: others.length, rule };
    },
  };
}

const owner = (id: string, login: string, display_name: string): NetworkOwner => ({ id, login, display_name, role: 'owner', is_active: true, created_at: '2026-12-01T09:00:00.000Z' });

export function createMockOperatorNetworkService({ delayMs = 300, fail = false }: { delayMs?: number; fail?: boolean } = {}): OperatorNetworkService {
  let free: FreeVenue[] = [
    { id: 'venue-zerno', name: 'Кавʼярня «Зерно»', address: 'вул. Січових Стрільців, 5, Львів' },
    { id: 'venue-smak', name: 'Їдальня «Смаколик»', address: 'просп. Науки, 14, Харків' },
  ];
  const networks: NetworkDetail[] = [
    { id: 'network-khlib', name: 'Пекарні «Хліб»', version: 1, created_at: '2026-12-01T09:00:00.000Z', venues: POINTS.map((p) => ({ ...p })), owners: [owner('own-khlib', 'owner.khlib', 'Оксана Мельник')] },
  ];
  let seq = 0;
  const wait = () => new Promise<void>((resolve, reject) => setTimeout(() => (fail ? reject(new NetworkError('NETWORK')) : resolve()), delayMs));
  const find = (id: string) => {
    const network = networks.find((n) => n.id === id);
    if (!network) throw new NetworkError('NOT_FOUND');
    return network;
  };
  const copy = (n: NetworkDetail): NetworkDetail => ({ ...n, venues: [...n.venues], owners: [...n.owners] });

  return {
    async list() {
      await wait();
      return networks.map((n) => ({ id: n.id, name: n.name, version: n.version, venues_count: n.venues.length, owners_count: n.owners.filter((o) => o.is_active).length, created_at: n.created_at }));
    },
    async get(id) {
      await wait();
      return copy(find(id));
    },
    async create(name) {
      await wait();
      seq += 1;
      const network: NetworkDetail = { id: `network-new-${String(seq)}`, name: name.trim(), version: 1, created_at: new Date().toISOString(), venues: [], owners: [] };
      networks.unshift(network);
      return copy(network);
    },
    async freeVenues() {
      await wait();
      return [...free];
    },
    async addVenue(networkId, venueId) {
      await wait();
      const network = find(networkId);
      const venue = free.find((v) => v.id === venueId);
      if (!venue) throw new NetworkError('VENUE_IN_OTHER_NETWORK');
      free = free.filter((v) => v.id !== venueId);
      network.venues = [...network.venues, { ...venue, status: 'active' as const }].sort((a, b) => a.name.localeCompare(b.name));
      network.version += 1;
      return copy(network);
    },
    async removeVenue(networkId, venueId) {
      await wait();
      const network = find(networkId);
      const venue = network.venues.find((v) => v.id === venueId);
      if (!venue) throw new NetworkError('NOT_FOUND');
      network.venues = network.venues.filter((v) => v.id !== venueId);
      free = [...free, { id: venue.id, name: venue.name, address: venue.address }];
      network.version += 1;
      return copy(network);
    },
    async addOwner(networkId, input) {
      await wait();
      const network = find(networkId);
      if (networks.some((n) => n.owners.some((o) => o.login === input.login)) || input.login === 'admin.maria') throw new NetworkError('LOGIN_TAKEN');
      seq += 1;
      const created = owner(`own-new-${String(seq)}`, input.login, input.display_name);
      network.owners = [...network.owners, created];
      return created;
    },
    async resetOwnerPassword(networkId, ownerId) {
      await wait();
      if (!find(networkId).owners.some((o) => o.id === ownerId && o.is_active)) throw new NetworkError('NOT_FOUND');
    },
    async deactivateOwner(networkId, ownerId) {
      await wait();
      const network = find(networkId);
      const current = network.owners.find((o) => o.id === ownerId);
      if (!current) throw new NetworkError('NOT_FOUND');
      const off = { ...current, is_active: false };
      network.owners = network.owners.map((o) => (o.id === ownerId ? off : o));
      return off;
    },
  };
}
