import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ChangePasswordBody, CodeBody, DisableBody, LoginBody, LoginResponse, PasswordBody, VerificationResponse } from './auth.dto';
import { AuthService } from './auth.service';

@ApiTags('Cuenta')
@ApiCookieAuth('owner')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login') @HttpCode(200)
  @ApiOperation({ security: [] })
  @ApiOkResponse({ type: LoginResponse, description: 'Crea la cookie de sesión pendiente.' })
  @ApiUnauthorizedResponse({ description: 'Credenciales inválidas.' })
  login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: LoginBody) {
    return this.auth.login(req, res, body);
  }

  @Post('totp') @HttpCode(200)
  @ApiOkResponse({ type: VerificationResponse, description: 'Rota la cookie a una sesión verificada.' })
  totp(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: CodeBody) {
    return this.auth.verify(req, res, body.code, false);
  }

  @Post('recovery') @HttpCode(200)
  @ApiOkResponse({ type: VerificationResponse, description: 'Consume el código y crea una sesión verificada.' })
  recovery(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: CodeBody) {
    return this.auth.verify(req, res, body.code, true);
  }

  @Get('me')
  async me(@Req() req: Request) {
    await this.auth.session(req);
    return { authenticated: true };
  }

  @Post('reauth') @HttpCode(204)
  @ApiResponse({ status: 204, description: 'Confirma la identidad durante diez minutos sin extender la sesión.' })
  @ApiUnauthorizedResponse({ description: 'Contraseña incorrecta o sesión no disponible.' })
  @ApiResponse({ status: 429, description: 'Demasiados intentos.' })
  reauthenticate(@Req() req: Request, @Body() body: PasswordBody) {
    return this.auth.reauthenticate(req, body);
  }

  @Get('sessions')
  @ApiOkResponse({ description: 'Sesiones verificadas con identificador público, dispositivo, navegador y última actividad.', schema: {
    type: 'array', items: { type: 'object', properties: {
      id: { type: 'string', format: 'uuid' }, current: { type: 'boolean' },
      device: { type: 'string', nullable: true }, browser: { type: 'string', nullable: true },
      createdAt: { type: 'string', format: 'date-time' }, expiresAt: { type: 'string', format: 'date-time' },
      lastSeenAt: { type: 'string', format: 'date-time', nullable: true },
    } },
  } })
  sessions(@Req() req: Request) {
    return this.auth.sessions(req);
  }

  @Delete('sessions/:id') @HttpCode(204)
  revoke(@Req() req: Request, @Param('id') id: string) {
    return this.auth.revoke(req, id);
  }

  @Post('logout') @HttpCode(204)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.logout(req, res);
  }

  @Post('password') @HttpCode(204)
  changePassword(@Req() req: Request, @Body() body: ChangePasswordBody) {
    return this.auth.changePassword(req, body);
  }

  @Post('recovery/regenerate') @HttpCode(200)
  regenerate(@Req() req: Request, @Body() body: PasswordBody) {
    return this.auth.regenerateRecovery(req, body);
  }

  @Post('totp/enroll') @HttpCode(200)
  enroll(@Req() req: Request, @Body() body: PasswordBody) {
    return this.auth.beginTotpEnroll(req, body);
  }

  @Post('totp/confirm') @HttpCode(200)
  confirm(@Req() req: Request, @Body() body: CodeBody) {
    return this.auth.confirmTotp(req, body);
  }

  @Post('2fa/disable') @HttpCode(204)
  disable(@Req() req: Request, @Body() body: DisableBody) {
    return this.auth.disableTotp(req, body);
  }

  @Post('sessions/revoke-all') @HttpCode(200)
  @ApiResponse({ status: 403, description: 'Se requiere confirmación reciente.' })
  revokeAll(@Req() req: Request) {
    return this.auth.revokeAllSessions(req);
  }
}
