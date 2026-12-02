import { JwtService } from '@nestjs/jwt';
import { WsException } from '@nestjs/websockets';
import { RealtimeService } from './realtime.service';
import { TokenService } from '../auth/token.service';
import { TOPICS } from '../messaging/messaging.types';

const vehiculeId = '0b3c1a52-8d5e-4a8f-9f43-7c2a9b1d6e01';
const otherVehiculeId = '7f1e2d3c-4b5a-4e6f-8a9b-0c1d2e3f4a5b';

function fakeSocket(token?: string) {
  return {
    handshake: { auth: { token }, headers: {} },
    data: {} as Record<string, any>,
    emit: jest.fn(),
    disconnect: jest.fn(),
    join: jest.fn(),
    leave: jest.fn(),
  };
}

describe('RealtimeService (socket)', () => {
  const tokens = new TokenService(new JwtService({}));
  const events = { publish: jest.fn().mockResolvedValue(undefined), subscribe: jest.fn() };
  const gateway = new RealtimeService(tokens, events);

  const connect = (token?: string) => {
    const socket = fakeSocket(token);
    gateway.handleConnection(socket as any);
    return socket;
  };

  const userToken = (role: string) => tokens.signUser({ sub: 'u1', email: 'a@b.com', role });
  const deviceToken = (id = vehiculeId) => tokens.signDevice(id).token;

  const location = (id = vehiculeId) => ({
    vehiculeId: id,
    eventId: 'a3bb189e-8bf9-4888-9912-ace4e6543002',
    sequence: 1,
    latitude: -9.41,
    longitude: -40.5,
    capturedAt: new Date().toISOString(),
  });

  beforeEach(() => events.publish.mockClear());

  it('desconecta sem token ou com token inválido', () => {
    expect(connect().disconnect).toHaveBeenCalled();
    expect(connect('lixo').disconnect).toHaveBeenCalled();
  });

  it('USER comum não acompanha localização de ninguém', () => {
    const socket = connect(userToken('USER'));
    expect(() => gateway.handleVehiculeJoin(socket as any, { vehiculeId })).toThrow(WsException);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('ADMIN acompanha a localização', () => {
    const socket = connect(userToken('ADMIN'));
    gateway.handleVehiculeJoin(socket as any, { vehiculeId });
    expect(socket.join).toHaveBeenCalledWith(`vehicule:${vehiculeId}`);
  });

  it('dispositivo não entra em sala de acompanhamento', () => {
    const socket = connect(deviceToken());
    expect(socket.data.auth.type).toBe('tracking-device');
    expect(() => gateway.handleVehiculeJoin(socket as any, { vehiculeId })).toThrow(WsException);
  });

  it('dispositivo envia a própria posição para o tópico de localização', async () => {
    const socket = connect(deviceToken());
    await gateway.handleLocationUpdate(socket as any, location());

    expect(events.publish).toHaveBeenCalledWith(
      TOPICS.LOCATION,
      expect.objectContaining({ key: vehiculeId }),
    );
    expect(socket.emit).toHaveBeenCalledWith('location.accepted', expect.anything());
  });

  it('dispositivo não envia posição de outra unidade', async () => {
    const socket = connect(deviceToken());
    await expect(gateway.handleLocationUpdate(socket as any, location(otherVehiculeId))).rejects.toThrow(WsException);
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('USER comum não envia posição', async () => {
    const socket = connect(userToken('USER'));
    await expect(gateway.handleLocationUpdate(socket as any, location())).rejects.toThrow(WsException);
  });
});
