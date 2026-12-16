import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller.js';
import { TrackingModule } from '../tracking/tracking.module.js';

@Module({ imports: [TrackingModule], controllers: [CustomersController] })
export class CustomersModule {}
