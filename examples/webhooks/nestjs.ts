import 'reflect-metadata';
import { BillingFR, isBillingFRError } from '@alk-innovations/billing-fr';
import {
  BadRequestException,
  Controller,
  type DynamicModule,
  Headers,
  HttpCode,
  Inject,
  Module,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request } from 'express';

@Controller('webhooks/stripe')
class StripeWebhookController {
  constructor(@Inject(BillingFR) private readonly billing: BillingFR) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string,
  ): Promise<void> {
    if (!request.rawBody) throw new Error('Create the application with rawBody: true.');
    try {
      await this.billing.webhooks.receive({ payload: request.rawBody, signature });
    } catch (error) {
      if (isBillingFRError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID') {
        throw new BadRequestException();
      }
      // NestJS answers 500, and Stripe delivers the event again later.
      throw error;
    }
  }
}

@Module({})
export class BillingModule {
  static register(billing: BillingFR): DynamicModule {
    return {
      module: BillingModule,
      controllers: [StripeWebhookController],
      providers: [{ provide: BillingFR, useValue: billing }],
      exports: [BillingFR],
    };
  }
}

export const createNestApp = (billing: BillingFR) =>
  // `rawBody` keeps the exact bytes that Stripe signed.
  NestFactory.create(BillingModule.register(billing), { rawBody: true, logger: false });
