import { Module } from "@nestjs/common";
import { TrackingController } from "./tracking.controller";
import { TrackingService } from "./tracking.service";
import { TrackingScheduler } from "./tracking.scheduler";
import { TelemetryIngestService } from "./telemetry-ingest.service";
import { AuthModule } from "../auth/auth.module";
import { RealtimeModule } from "../realtime/realtime.module";

@Module({
    imports: [AuthModule, RealtimeModule],
    controllers: [TrackingController],
    providers: [TrackingService, TrackingScheduler, TelemetryIngestService],
    exports: [TrackingService],
})
export class TrackingModule { }
