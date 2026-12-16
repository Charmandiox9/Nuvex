import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBadRequestResponse, ApiForbiddenResponse, ApiOkResponse, ApiUnauthorizedResponse, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from '../auth/auth.service';
import { RedeemBody, SendBody, ShareBody, SharePageQuery } from './shares.dto';
import { SharesService } from './shares.service';

@ApiTags('Enlaces')
@Controller('shares')
@ApiCookieAuth('owner')
export class ShareController {
  constructor(private readonly auth: AuthService, private readonly shares: SharesService) {}

  @Get()
  async list(@Req() req: Request) {
    return (await this.shares.list((await this.auth.session(req)).ownerId, { limit: 100 })).items;
  }

  @Get('page')
  @ApiOkResponse({ description: 'Enlaces del propietario con estado, permisos y canjes. nextCursor se omite al final.', schema: {
    type: 'object', required: ['items'], properties: {
      items: { type: 'array', items: { type: 'object', properties: {
        id: { type: 'string' }, entryId: { type: 'string' }, entryName: { type: 'string' },
        status: { type: 'string', enum: ['active', 'expired', 'exhausted', 'revoked'] },
        expiresAt: { type: 'string', format: 'date-time' }, allowDownload: { type: 'boolean' },
        remaining: { type: 'integer' }, maxUses: { type: 'integer' }, lastRedeemedAt: { type: 'string', format: 'date-time', nullable: true },
      } } }, nextCursor: { type: 'string', format: 'uuid' },
    },
  } })
  @ApiBadRequestResponse({ description: 'Filtro o paginación inválidos.' })
  @ApiUnauthorizedResponse({ description: 'Se requiere una sesión verificada.' })
  async page(@Req() req: Request, @Query() query: SharePageQuery) {
    return this.shares.list((await this.auth.session(req)).ownerId, query);
  }

  @Post()
  async create(@Req() req: Request, @Body() input: ShareBody) {
    return this.shares.create((await this.auth.session(req)).ownerId, input);
  }

  @Post(':id/send') @HttpCode(204)
  async send(@Req() req: Request, @Param('id') id: string, @Body() body: SendBody) {
    await this.shares.send((await this.auth.session(req)).ownerId, id, body.to, body.code);
  }

  @Post(':id/renew') @HttpCode(200)
  async renew(@Req() req: Request, @Param('id') id: string) {
    return this.shares.renew((await this.auth.session(req)).ownerId, id);
  }

  @Post('revoke-all') @HttpCode(200)
  @ApiOkResponse({ description: 'Revoca enlaces vigentes, incluidos los que no admiten más canjes.', schema: {
    type: 'object', properties: { revoked: { type: 'integer' } },
  } })
  @ApiForbiddenResponse({ description: 'Se requiere confirmación reciente.' })
  @ApiUnauthorizedResponse({ description: 'Se requiere una sesión verificada.' })
  async revokeAll(@Req() req: Request) {
    return this.shares.revokeAll((await this.auth.recentSession(req)).ownerId);
  }

  @Delete(':id') @HttpCode(204)
  async revoke(@Req() req: Request, @Param('id') id: string) {
    const { ownerId } = await this.auth.session(req);
    await this.shares.revoke(ownerId, id);
  }
}

@ApiTags('Invitados')
@Controller('guest/:shareId')
export class GuestController {
  constructor(private readonly shares: SharesService) {}

  @Post('redeem') @HttpCode(200)
  redeem(@Param('shareId') id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() input: RedeemBody) {
    return this.shares.redeem(id, input.code, req, res);
  }

  @Get() @ApiCookieAuth('guest')
  view(@Param('shareId') id: string, @Req() req: Request, @Query('entry') entryId?: string,
    @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.shares.view(id, req, entryId, cursor, Number(limit) || undefined);
  }

  @Post('preview/:id') @HttpCode(202) @ApiCookieAuth('guest')
  prepare(@Param('shareId') shareId: string, @Param('id') id: string, @Req() req: Request) {
    return this.shares.prepare(shareId, id, req);
  }

  @Get('content/:id') @ApiCookieAuth('guest')
  content(@Param('shareId') shareId: string, @Param('id') id: string, @Req() req: Request, @Res() res: Response, @Query('mode') mode = 'preview') {
    return this.shares.content(shareId, id, req, res, mode);
  }

  @Get('archive') @ApiCookieAuth('guest')
  archive(@Param('shareId') shareId: string, @Req() req: Request, @Res() res: Response, @Query('entry') entryId?: string) {
    return this.shares.archive(shareId, req, res, entryId);
  }
}
