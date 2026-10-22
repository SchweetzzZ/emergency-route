import { Module } from "@nestjs/common";
import { DispatchService } from "./dispatch.service";
import { DispatchController } from "./dispatch.controller";
import { DispatchJobsWorker } from "./dispatch.jobs";
import { VehiculesModule } from "../vehicules/vehicules.module";
import { RealtimeModule } from "../realtime/realtime.module";

@Module({
    imports: [VehiculesModule, RealtimeModule],
    controllers: [DispatchController],
    // PrismaService vem do PrismaModule global (antes era registrado de novo aqui e abria outro pool).
    providers: [DispatchService, DispatchJobsWorker],
    exports: [DispatchService]
})
export class DispatchModule { }
