import { Module } from '@nestjs/common';
import { SupportController, SupportInboxController } from './support.controller.js';

@Module({ controllers: [SupportController, SupportInboxController] })
export class SupportModule {}
