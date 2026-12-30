import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient } from 'pg';
import { ApiError } from '../common/api-error';
import type { StaffRole } from '../auth/access-policy';
import { SALE_RECEIPTS_READER, SALE_RECEIPTS_WRITER, type SaleReceiptsReader, type SaleReceiptsWriter } from '../common/sale-receipts.port';
import { Env } from '../config/env';
import { PG_POOL } from '../database/database.module';
import { isUniqueViolation, withTransaction } from '../database/transaction';
import { toLotResponse } from '../lots/lots.dto';
import { LotsService } from '../lots/lots.service';
import { deriveOrderSecrets, hashQrToken, randomConfirmationCode } from './order-secrets';
import { OrderConfirmation, OrderConfirmationRequest, OrderQr, toBuyerReceipt, toVenueOrder, VenueOrder, VenueOrderList } from './orders.dto';
import { OrderRecord, ordersRepository } from './orders.repository';
import { renderQrPng } from './qr-image';

/** Currency of every lot (lots.currency is CHECK = 'UAH'). */
const LOT_CURRENCY = 'UAH';
/** A second pass only follows a lost race for the same order_id; a third is never needed. */
const MAX_ATTEMPTS = 2;
/** 2^30 codes per venue: a clash is rare and a second one rarer still; the limit only stops a runaway loop. */
const MAX_CODE_TRIES = 10;
/** Upper bound of the staff list: far above one venue's day; past it the latest-window orders are not listed (PRD 2.10). */
const VENUE_ORDERS_LIMIT = 200;

export interface ConfirmResult {
  created: boolean;
  confirmation: OrderConfirmation;
}

/** SHA-256 of the request with fields in name order; the time is normalised, so `+03:00` and `Z` forms match. */
function requestHash(body: OrderConfirmationRequest): Buffer {
  const canonical = JSON.stringify([
    ['currency', body.currency],
    ['lot_id', body.lot_id.toLowerCase()],
    ['order_id', body.order_id.toLowerCase()],
    ['purchased_at', new Date(body.purchased_at).toISOString()],
    ['quantity', body.quantity],
    ['unit_price_minor', body.unit_price_minor],
  ]);
  return createHash('sha256').update(canonical, 'utf8').digest();
}

function toConfirmation(order: OrderRecord): OrderConfirmation {
  return {
    order_id: order.orderId,
    lot_id: order.lotId,
    quantity: order.quantity,
    status: 'confirmed',
    confirmation_code: order.confirmationCode,
    remaining_quantity: order.remainingQuantity,
    qr_path: `/v1/orders/${order.orderId}/qr`,
  };
}

/** Purchases confirmed by the B2C module and their QR codes (design doc, section 2.3.3.3). */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger('Orders');
  private readonly qrSecret: string;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly lots: LotsService,
    config: ConfigService<Env, true>,
    /** Absent when the fiscal module is not loaded: orders work the same, with no receipts (FR-FIS-18). */
    @Optional() @Inject(SALE_RECEIPTS_WRITER) private readonly receipts?: SaleReceiptsWriter,
    @Optional() @Inject(SALE_RECEIPTS_READER) private readonly reader?: SaleReceiptsReader,
  ) {
    this.qrSecret = config.get('QR_TOKEN_SECRET', { infer: true });
  }

  /** The venue's orders awaiting pickup (list "Очікують видачі" and new-order polling), without any redemption secret. */
  async listForVenue(venueId: string, role: StaffRole): Promise<VenueOrderList> {
    const orders = await ordersRepository.listAwaitingForVenue(this.pool, venueId, VENUE_ORDERS_LIMIT);
    return { orders: await this.withReceipts(venueId, role, orders.map(toVenueOrder)) };
  }

  /** The admin also sees each order's fiscal receipt (null without one); the cashier never does (UC-5). */
  private async withReceipts(venueId: string, role: StaffRole, orders: VenueOrder[]): Promise<VenueOrder[]> {
    if (role !== 'admin') return orders;
    const receipts = this.reader ? await this.reader.findForOrders(venueId, orders.map((order) => order.order_id)) : null;
    return orders.map((order) => ({ ...order, fiscal_receipt: receipts?.get(order.order_id) ?? null }));
  }

  /** One order of the venue; another venue's order is the same 404 as a missing one. */
  async getForVenue(venueId: string, orderId: string, role: StaffRole): Promise<VenueOrder> {
    const order = await ordersRepository.findForVenue(this.pool, venueId, orderId);
    if (!order) throw ApiError.orderNotFound(orderId);
    const [view] = await this.withReceipts(venueId, role, [toVenueOrder(order)]);
    if (!view) throw ApiError.orderNotFound(orderId);
    return view;
  }

  /**
   * «Оформити повернення» (UC-7, PRD 6.13): any order of the venue, given out or not, with no time limit. The lot's
   * stock does not change; the money goes back through the buyer's app. The order row is locked first, so a
   * concurrent give-out or a second refund waits and then sees `refunded`.
   */
  async refund(venueId: string, orderId: string, userId: string): Promise<VenueOrder> {
    await withTransaction(this.pool, async (client) => {
      const order = await ordersRepository.lockForRefund(client, venueId, orderId);
      if (!order) throw ApiError.orderNotFound(orderId);
      if (order.status === 'refunded') throw ApiError.orderAlreadyRefunded(orderId);
      await ordersRepository.markRefunded(client, orderId, userId);
      await this.receipts?.onRefunded(client, { orderId, venueId });
    });
    this.logger.log(JSON.stringify({ event: 'order.refunded', order_id: orderId, user_id: userId }));
    void this.receipts?.afterCommit(orderId);
    return this.getForVenue(venueId, orderId, 'admin');
  }

  /**
   * Idempotent by order_id: a repeat with the same data from the same API key returns the first result and takes
   * nothing more. Another key gets ORDER_ID_CONFLICT, so it never sees the order's confirmation code.
   */
  async confirm(body: OrderConfirmationRequest, apiKeyId: string): Promise<ConfirmResult> {
    const orderId = body.order_id.toLowerCase();
    const hash = requestHash(body);
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.tryConfirm(orderId, body, hash, apiKeyId);
      } catch (error) {
        // Two requests with a new order_id (or one new code) at once: the loser re-reads and retries.
        if (!isUniqueViolation(error) || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
  }

  /** Only for the API key that confirmed the order; any other key gets the same 404 as for an unknown order. */
  async getQr(orderId: string, apiKeyId: string): Promise<OrderQr> {
    const order = await ordersRepository.find(this.pool, orderId.toLowerCase());
    if (!order || order.apiKeyId !== apiKeyId) throw ApiError.orderNotFound(orderId);
    const lot = toLotResponse(await this.lots.getPublished(order.lotId));
    const { token } = deriveOrderSecrets(this.qrSecret, order.orderId);
    const receipts = this.reader ? await this.reader.findForOrders(order.venueId, [order.orderId]) : null;
    return {
      order_id: order.orderId,
      confirmation_code: order.confirmationCode,
      status: order.status === 'refunded' ? 'refunded' : order.status === 'redeemed' ? 'picked_up' : 'awaiting_pickup',
      fiscal_receipt: toBuyerReceipt(receipts?.get(order.orderId)),
      qr_image: { mime_type: 'image/png', data_base64: await renderQrPng(token) },
      pickup_from: lot.pickup_from,
      pickup_to: lot.pickup_to,
      venue: lot.venue,
    };
  }

  /**
   * The derived code, or a random one if another order of the venue already has it. Two purchases racing
   * for one code hit orders_venue_code_key; confirm() then retries and this check sees the winner.
   */
  private async freeCode(client: PoolClient, venueId: string, derived: string): Promise<string> {
    let code = derived;
    for (let tries = 1; await ordersRepository.isCodeTaken(client, venueId, code); tries += 1) {
      if (tries >= MAX_CODE_TRIES) throw new Error('No free confirmation code found');
      code = randomConfirmationCode();
    }
    return code;
  }

  private async tryConfirm(orderId: string, body: OrderConfirmationRequest, hash: Buffer, apiKeyId: string): Promise<ConfirmResult> {
    const result = await withTransaction(this.pool, async (client) => {
      const existing = await ordersRepository.find(client, orderId);
      if (existing) {
        if (!existing.requestHash.equals(hash) || existing.apiKeyId !== apiKeyId) throw ApiError.orderIdConflict(orderId);
        return { created: false, confirmation: toConfirmation(existing) };
      }

      const lot = await this.lots.lockForOrder(client, body.lot_id);
      if (lot.status !== 'active') throw ApiError.lotNotAvailable(lot.id, lot.status);
      if (body.currency !== LOT_CURRENCY) throw ApiError.currencyMismatch(LOT_CURRENCY, body.currency);
      if (Date.now() > lot.pickupTo.getTime()) throw ApiError.pickupWindowClosed(lot.pickupTo);
      if (lot.quantity < body.quantity) throw ApiError.insufficientQuantity(lot.id, body.quantity, lot.quantity);

      const remaining = await this.lots.takeForOrder(client, lot, body.quantity);
      const secrets = deriveOrderSecrets(this.qrSecret, orderId);
      const code = await this.freeCode(client, lot.venueId, secrets.code);
      const order: OrderRecord = {
        orderId,
        venueId: lot.venueId,
        lotId: lot.id,
        quantity: body.quantity,
        unitPriceMinor: body.unit_price_minor,
        currency: body.currency,
        requestHash: hash,
        confirmationCode: code,
        remainingQuantity: remaining,
        status: 'confirmed',
        apiKeyId,
      };
      await ordersRepository.insert(client, {
        ...order,
        purchasedAt: new Date(body.purchased_at),
        tokenHash: hashQrToken(secrets.token),
      });
      await this.receipts?.onConfirmed(client, {
        orderId,
        venueId: lot.venueId,
        lotId: lot.id,
        lotName: lot.name,
        quantity: body.quantity,
        unitPriceMinor: body.unit_price_minor,
      });
      return { created: true, confirmation: toConfirmation(order) };
    });
    if (result.created) {
      this.logger.log(JSON.stringify({ event: 'order.confirmed', order_id: orderId, lot_id: body.lot_id }));
      void this.receipts?.afterCommit(orderId);
    }
    return result;
  }
}
