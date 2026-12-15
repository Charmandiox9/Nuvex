import { Controller, Get, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthService } from '../auth/auth.service';
import { QueueService } from './queue.service';

@ApiTags('Procesamiento')
@ApiCookieAuth('owner')
@Controller('worker')
export class QueueController {
  constructor(private readonly auth: AuthService, private readonly queue: QueueService) {}

  @Get('metrics')
  @ApiUnauthorizedResponse({ description: 'Se requiere una sesión verificada.' })
  @ApiOkResponse({ description: 'Contadores de la cola de esta instalación, sin datos de los trabajos.', schema: {
    type: 'object', properties: {
      workers: { type: 'integer' }, waiting: { type: 'integer' }, active: { type: 'integer' },
      completed: { type: 'integer' }, failed: { type: 'integer' }, longestActiveSeconds: { type: 'integer' },
    },
  } })
  async metrics(@Req() req: Request) {
    await this.auth.session(req);
    return this.queue.metrics();
  }
}
