import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller.js';
import { CompanySupportController } from './company-support.controller.js';
import { UsersModule } from '../users/users.module.js';

@Module({ imports: [UsersModule], controllers: [PlatformController, CompanySupportController] })
export class PlatformModule {}
