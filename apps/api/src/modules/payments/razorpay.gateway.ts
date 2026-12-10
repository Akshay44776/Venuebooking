import { Inject, Injectable, Logger } from '@nestjs/common';
import Razorpay from 'razorpay';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';

export interface GatewayOrder {
  id: string;
  amountPaise: number;
  currency: 'INR';
  receipt: string;
}

export interface GatewayPayment {
  id: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method: string | null;
}

export interface GatewayRefund {
  id: string;
  paymentId: string;
  amountPaise: number;
  status: 'pending' | 'processed' | 'failed';
}

export const RAZORPAY_GATEWAY = 'Phase4RazorpayGateway';

export interface RazorpayGateway {
  getPublicKeyId(): string;
  createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<GatewayOrder>;
  fetchOrderPayments(orderId: string): Promise<GatewayPayment[]>;
  createRefund(input: { paymentId: string; amountPaise: number; reason: string }): Promise<GatewayRefund>;
}

@Injectable()
export class EnvRazorpayGateway implements RazorpayGateway {
  private readonly log = new Logger('RazorpayGateway');
  private readonly keyId: string;
  private readonly keySecret: string;
  private client?: InstanceType<typeof Razorpay>;

  constructor(@Inject(ENV) env: Env) {
    this.keyId = env.RAZORPAY_KEY_ID.trim();
    this.keySecret = env.RAZORPAY_KEY_SECRET.trim();

    if (this.keyId.startsWith('rzp_live_') && env.NODE_ENV !== 'production') {
      throw new Error('Refusing live Razorpay key outside production — use rzp_test_* test keys.');
    }
  }

  private sdk(): InstanceType<typeof Razorpay> {
    if (!this.keyId || !this.keySecret) {
      throw new ApiException(
        'INTERNAL',
        'Razorpay test keys are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.',
      );
    }
    if (!this.client) {
      this.client = new Razorpay({ key_id: this.keyId, key_secret: this.keySecret });
    }
    return this.client;
  }

  getPublicKeyId(): string {
    if (!this.keyId) {
      throw new ApiException('INTERNAL', 'RAZORPAY_KEY_ID is not configured in .env.');
    }
    return this.keyId;
  }

  async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<GatewayOrder> {
    const order = await this.sdk().orders.create({
      amount: input.amountPaise,
      currency: 'INR',
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
    });
    this.log.log(`Created Razorpay order id=${order.id} amountPaise=${input.amountPaise}`);
    return {
      id: order.id,
      amountPaise: Number(order.amount),
      currency: 'INR',
      receipt: String(order.receipt ?? input.receipt),
    };
  }

  async fetchOrderPayments(orderId: string): Promise<GatewayPayment[]> {
    const res = await this.sdk().orders.fetchPayments(orderId);
    const items = (res?.items ?? []) as Array<{
      id: string;
      order_id?: string;
      amount: number | string;
      currency?: string;
      status?: string;
      method?: string | null;
    }>;
    return items.map((item) => ({
      id: item.id,
      orderId: item.order_id ?? orderId,
      amountPaise: Number(item.amount),
      currency: String(item.currency ?? 'INR'),
      status: (item.status as GatewayPayment['status']) ?? 'created',
      method: item.method ?? null,
    }));
  }

  async createRefund(input: { paymentId: string; amountPaise: number; reason: string }): Promise<GatewayRefund> {
    const refund = await this.sdk().payments.refund(input.paymentId, {
      amount: input.amountPaise,
      speed: 'normal',
      notes: { reason: input.reason.slice(0, 200) },
    });
    this.log.log(`Created Razorpay refund id=${refund.id} paymentId=${input.paymentId} amountPaise=${input.amountPaise}`);
    return {
      id: refund.id,
      paymentId: input.paymentId,
      amountPaise: Number(refund.amount ?? input.amountPaise),
      status: refund.status === 'processed' ? 'processed' : refund.status === 'failed' ? 'failed' : 'pending',
    };
  }
}
