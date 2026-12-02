import { randomUUID } from 'crypto';

/**
 * Prisma falso em memória, só com o que o despacho usa.
 * Permite testar as regras (incluindo "dois despachos da mesma viatura") sem banco.
 */
type Row = Record<string, any>;
type Where = Record<string, any>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === 'object' && 'in' in cond) return cond.in.includes(row[key]);
    return row[key] === cond;
  });
}

function table(rows: Row[], relations: (row: Row) => Row = (r) => r, defaults: Row = {}) {
  const withInclude = (row: Row | undefined, include?: unknown) =>
    row ? (include ? relations({ ...row }) : { ...row }) : null;
  return {
    rows,
    findUnique: async ({ where, include }: any) => withInclude(rows.find((r) => matches(r, where)), include),
    findMany: async ({ where }: any = {}) => rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    count: async ({ where }: any = {}) => rows.filter((r) => matches(r, where)).length,
    create: async ({ data, include }: any) => {
      const row = { id: randomUUID(), createdAt: new Date(), ...defaults, ...data };
      rows.push(row);
      return withInclude(row, include);
    },
    createMany: async ({ data }: any) => {
      for (const d of data) rows.push({ id: randomUUID(), ...d });
      return { count: data.length };
    },
    update: async ({ where, data }: any) => {
      const row = rows.find((r) => matches(r, where));
      if (!row) throw new Error('Record not found');
      Object.assign(row, data);
      return { ...row };
    },
    updateMany: async ({ where, data }: any) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  };
}

export function createFakePrisma() {
  const incidents: Row[] = [];
  const vehicules: Row[] = [];
  const assignments: Row[] = [];
  const outbox: Row[] = [];

  const prisma: any = {
    incident: table(incidents),
    vehicule: table(vehicules),
    assignment: table(assignments, (a) => ({
      ...a,
      incident: incidents.find((i) => i.id === a.incidentId),
      vehicule: vehicules.find((v) => v.id === a.vehiculeId),
    }), { status: 'ASSIGNED' }),
    outboxMessage: table(outbox),
    // Como no Postgres: se a função lançar erro, tudo que ela mudou é desfeito.
    $transaction: async (fn: (tx: any) => Promise<unknown>) => {
      const tables = [incidents, vehicules, assignments, outbox];
      const snapshot = tables.map((rows) => rows.map((r) => ({ ...r })));
      try {
        return await fn(prisma);
      } catch (err) {
        tables.forEach((rows, i) => rows.splice(0, rows.length, ...snapshot[i]));
        throw err;
      }
    },
  };

  return {
    prisma,
    incidents,
    vehicules,
    assignments,
    outbox,
    addIncident: (data: Row = {}) => {
      const row = { id: randomUUID(), status: 'PENDING', latitude: -9.41, longitude: -40.5, priority: 50, ...data };
      incidents.push(row);
      return row;
    },
    addVehicule: (data: Row = {}) => {
      const row = { id: randomUUID(), status: 'AVAILABLE', latitude: -9.4, longitude: -40.5, ...data };
      vehicules.push(row);
      return row;
    },
  };
}
