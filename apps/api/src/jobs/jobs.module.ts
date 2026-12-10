import { Module } from '@nestjs/common';
import { JobsController } from './jobs.controller.js';
import { JobActionsController } from './job-actions.controller.js';
import { JobBillingController } from './job-billing.controller.js';
import { PartRequestsController } from './part-requests.controller.js';
import { OrdersController } from './orders.controller.js';
import { AssemblyController } from './assembly.controller.js';
import { TrackingModule } from '../tracking/tracking.module.js';

@Module({ imports: [TrackingModule], controllers: [PartRequestsController, OrdersController, AssemblyController, JobsController, JobActionsController, JobBillingController] })
export class JobsModule {}
