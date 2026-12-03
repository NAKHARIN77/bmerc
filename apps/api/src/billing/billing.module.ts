import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';
import { CryptoBillingController, CryptoPlatformController } from './crypto.controller.js';
import { WireBillingController, WirePlatformController } from './wire.controller.js';
import { PaymentChannelsController } from './channels.controller.js';

@Module({ controllers: [BillingController, StripeWebhookController, CryptoBillingController, CryptoPlatformController, WireBillingController, WirePlatformController, PaymentChannelsController] })
export class BillingModule {}
