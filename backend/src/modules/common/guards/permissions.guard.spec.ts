import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';
import { PermissionGuard } from './permissions.guard';
import { PERMISSIONS, permissionsForRole } from '../enums/permissions.enum';

const contextFor = (user: unknown): ExecutionContext =>
  ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('PermissionGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector & { getAllAndOverride: jest.Mock };
  const guard = new PermissionGuard(reflector);
  const user = { role: 'USER', permissions: permissionsForRole('USER') };
  const admin = { role: 'ADMIN', permissions: permissionsForRole('ADMIN') };

  it('USER não lê rastreio (localização é dado pessoal)', () => {
    reflector.getAllAndOverride.mockReturnValue([PERMISSIONS.tracking.read]);
    expect(guard.canActivate(contextFor(user))).toBe(false);
  });

  it('ADMIN lê rastreio', () => {
    reflector.getAllAndOverride.mockReturnValue([PERMISSIONS.tracking.read]);
    expect(guard.canActivate(contextFor(admin))).toBe(true);
  });

  it('USER lê incidentes', () => {
    reflector.getAllAndOverride.mockReturnValue([PERMISSIONS.incident.read]);
    expect(guard.canActivate(contextFor(user))).toBe(true);
  });

  it('sem usuário autenticado lança erro', () => {
    reflector.getAllAndOverride.mockReturnValue([PERMISSIONS.incident.read]);
    expect(() => guard.canActivate(contextFor(undefined))).toThrow();
  });
});
