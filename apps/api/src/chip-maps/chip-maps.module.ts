import { Module } from '@nestjs/common';
import { BoardHistoryController } from './board-history.controller.js';
import { BoardDesignsController, ChipMapsController } from './chip-maps.controller.js';

@Module({ controllers: [BoardHistoryController, BoardDesignsController, ChipMapsController] })
export class ChipMapsModule {}
