import 'dotenv/config';
import { env, corsOrigins } from './config/env';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

async function bootstrap() {
  // Valida o .env antes de tudo: falta de segredo = a API não sobe.
  const config = env();

  const app = await NestFactory.create(AppModule);

  app.use(cookieParser())
  // Sem CORS_ORIGINS, só a mesma origem (as páginas servidas em /public) acessa a API.
  app.enableCors({
    origin: corsOrigins(),
    credentials: true,
  })
  app.enableShutdownHooks()

  const swagger = new DocumentBuilder()
    .setTitle('Emergency API')
    .setDescription('Documentação da API de emergência')
    .setVersion('1.0')
    .addTag('Emergency')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swagger);
  SwaggerModule.setup('api/docs', app, document);
  await app.listen(config.PORT);
}
bootstrap();
