import { Module } from '@nestjs/common';
import { BoardDesignsController, ChipMapsController } from './chip-maps.controller.js';

@Module({ controllers: [BoardDesignsController, ChipMapsController] })
export class ChipMapsModule {}
