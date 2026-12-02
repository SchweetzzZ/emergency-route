import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DispatchService } from './dispatch.service';
import { OutboxService } from '../messaging/outbox/outbox.service';
import { JOBS, TOPICS } from '../messaging/messaging.types';
import { createFakePrisma } from '../../test-utils/fake-prisma';

describe('DispatchService', () => {
  let db: ReturnType<typeof createFakePrisma>;
  let service: DispatchService;
  let nearest: jest.Mock;

  beforeEach(() => {
    db = createFakePrisma();
    nearest = jest.fn();
    service = new DispatchService(db.prisma, { findNearestVehicule: nearest } as any, new OutboxService());
  });

  const vehicule = (id: string) => db.vehicules.find((v) => v.id === id)!;
  const incident = (id: string) => db.incidents.find((i) => i.id === id)!;

  it('despacha: muda os status e grava auditoria, notificação e prazo de aceite no outbox', async () => {
    const inc = db.addIncident();
    const veh = db.addVehicule();

    const assignment = await service.dispatchIncident({ incidentId: inc.id, vehiculeId: veh.id });

    expect(assignment.status).toBe('ASSIGNED');
    expect(incident(inc.id).status).toBe('IN_PROGRESS');
    expect(vehicule(veh.id).status).toBe('DISPATCHED');
    expect(db.outbox.map((m) => m.destination).sort()).toEqual(
      [TOPICS.AUDIT, JOBS.DISPATCH_ACCEPT_TIMEOUT, JOBS.DISPATCH_NOTIFY].sort(),
    );
    const timeout = db.outbox.find((m) => m.destination === JOBS.DISPATCH_ACCEPT_TIMEOUT)!;
    expect(timeout.delayMs).toBe(60000);
  });

  it('não despacha a mesma viatura duas vezes', async () => {
    const veh = db.addVehicule();
    await service.dispatchIncident({ incidentId: db.addIncident().id, vehiculeId: veh.id });

    await expect(
      service.dispatchIncident({ incidentId: db.addIncident().id, vehiculeId: veh.id }),
    ).rejects.toThrow(new BadRequestException('Veículo não está disponível'));
  });

  it('responde 404 para incidente ou viatura inexistente', async () => {
    const veh = db.addVehicule();
    await expect(
      service.dispatchIncident({ incidentId: '00000000-0000-4000-8000-000000000000', vehiculeId: veh.id }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('segue o fluxo completo e resolve o incidente no final', async () => {
    const inc = db.addIncident();
    const veh = db.addVehicule();
    const { id } = await service.dispatchIncident({ incidentId: inc.id, vehiculeId: veh.id });

    await service.acceptDispatch({ assignmentId: id });
    expect(vehicule(veh.id).status).toBe('DISPATCHED');
    await service.startRoute({ assignmentId: id });
    expect(vehicule(veh.id).status).toBe('EN_ROUTE');
    await service.arrivedAtScene({ assignmentId: id });
    expect(vehicule(veh.id).status).toBe('AT_INCIDENT');
    const done = await service.completedDispatch({ assignmentId: id });

    expect(done?.status).toBe('COMPLETED');
    expect(vehicule(veh.id).status).toBe('AVAILABLE');
    expect(incident(inc.id).status).toBe('RESOLVED');
  });

  it('recusa pular etapas', async () => {
    const { id } = await service.dispatchIncident({ incidentId: db.addIncident().id, vehiculeId: db.addVehicule().id });
    await expect(service.startRoute({ assignmentId: id })).rejects.toThrow('Despacho não está aceito');
  });

  it('altera a viatura do despacho, não outra', async () => {
    const outra = db.addVehicule();
    const veh = db.addVehicule();
    const { id } = await service.dispatchIncident({ incidentId: db.addIncident().id, vehiculeId: veh.id });

    await service.acceptDispatch({ assignmentId: id });
    await service.startRoute({ assignmentId: id });

    expect(vehicule(outra.id).status).toBe('AVAILABLE');
    expect(vehicule(veh.id).status).toBe('EN_ROUTE');
  });

  describe('prazo de aceite', () => {
    it('cancela, libera a viatura e devolve o incidente para a fila', async () => {
      const inc = db.addIncident();
      const veh = db.addVehicule();
      const { id } = await service.dispatchIncident({ incidentId: inc.id, vehiculeId: veh.id });

      await expect(service.expireIfNotAccepted(id)).resolves.toBe(true);

      expect(db.assignments[0].status).toBe('CANCELLED');
      expect(vehicule(veh.id).status).toBe('AVAILABLE');
      expect(incident(inc.id).status).toBe('PENDING');
    });

    it('não faz nada se a equipe já aceitou (a tarefa pode rodar mais de uma vez)', async () => {
      const { id } = await service.dispatchIncident({ incidentId: db.addIncident().id, vehiculeId: db.addVehicule().id });
      await service.acceptDispatch({ assignmentId: id });

      await expect(service.expireIfNotAccepted(id)).resolves.toBe(false);
      expect(db.assignments[0].status).toBe('ACCEPTED');
    });
  });

  it('cancelamento manual libera a viatura', async () => {
    const veh = db.addVehicule();
    const { id } = await service.dispatchIncident({ incidentId: db.addIncident().id, vehiculeId: veh.id });
    await service.acceptDispatch({ assignmentId: id });

    await service.cancelDispatch({ assignmentId: id });

    expect(vehicule(veh.id).status).toBe('AVAILABLE');
    await expect(service.cancelDispatch({ assignmentId: id })).rejects.toThrow('Despacho já foi encerrado');
  });

  describe('despacho automático', () => {
    it('responde 404 quando não há viatura livre', async () => {
      nearest.mockResolvedValue([]);
      await expect(service.autoDispatch(db.addIncident().id)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('tenta a próxima se a mais próxima foi pega por outro operador', async () => {
      const ocupada = db.addVehicule({ status: 'DISPATCHED' });
      const livre = db.addVehicule();
      nearest.mockResolvedValue([ocupada, livre]);

      const result = await service.autoDispatch(db.addIncident().id);

      expect(result.vehiculeId).toBe(livre.id);
    });
  });
});
