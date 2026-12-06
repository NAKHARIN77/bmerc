import { Module } from '@nestjs/common';
import { JobsController } from './jobs.controller.js';
import { JobActionsController } from './job-actions.controller.js';
import { JobBillingController } from './job-billing.controller.js';
import { PartRequestsController } from './part-requests.controller.js';
import { OrdersController } from './orders.controller.js';

@Module({ controllers: [PartRequestsController, OrdersController, JobsController, JobActionsController, JobBillingController] })
export class JobsModule {}
