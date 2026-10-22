import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategy/jwt.strategy';
import { TokenService } from './token.service';

@Module({
    imports: [
        PassportModule,
        // Sem segredo padrão: cada assinatura/verificação passa o seu pelo TokenService.
        JwtModule.register({}),
    ],
    controllers: [AuthController],
    providers: [AuthService, JwtStrategy, TokenService],
    exports: [AuthService, TokenService],
})
export class AuthModule { }
