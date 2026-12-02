import { JwtService } from '@nestjs/jwt';
import { TokenService } from './token.service';

describe('TokenService', () => {
  const tokens = new TokenService(new JwtService({}));
  const vehiculeId = '0b3c1a52-8d5e-4a8f-9f43-7c2a9b1d6e01';

  it('aceita o próprio token de cada tipo', () => {
    const user = tokens.signUser({ sub: 'u1', email: 'a@b.com', role: 'ADMIN' });
    const { token: device } = tokens.signDevice(vehiculeId);

    expect(tokens.verifyUser(user).sub).toBe('u1');
    expect(tokens.verifyDevice(device).vehiculeId).toBe(vehiculeId);
  });

  it('token de dispositivo NÃO serve como login de usuário', () => {
    const { token } = tokens.signDevice(vehiculeId);
    expect(() => tokens.verifyUser(token)).toThrow();
  });

  it('token de usuário NÃO serve como dispositivo', () => {
    const token = tokens.signUser({ sub: 'u1', email: 'a@b.com', role: 'ADMIN' });
    expect(() => tokens.verifyDevice(token)).toThrow();
  });
});
