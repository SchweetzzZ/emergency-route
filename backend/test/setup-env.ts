// Variáveis mínimas para os testes unitários (não usam banco nem brokers reais).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
process.env.JWT_SECRET ??= 'test-user-secret-0123456789abcdefghijklmnop';
process.env.DEVICE_JWT_SECRET ??= 'test-device-secret-0123456789abcdefghijklmn';
process.env.EVENT_BUS_DRIVER ??= 'memory';
process.env.JOB_QUEUE_DRIVER ??= 'memory';
process.env.DISPATCH_ACCEPT_TIMEOUT_MS ??= '60000';
