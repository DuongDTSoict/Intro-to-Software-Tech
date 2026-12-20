import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from './common/prisma.service';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { AuditService } from './common/audit.service';
import { AuthGuard } from './common/auth';
import { AuthController } from './modules/auth.controller';
import { CatalogController } from './modules/catalog.controller';
import { PatientController } from './modules/patient.controller';
import { ReceptionController } from './modules/reception.controller';
import { DoctorController } from './modules/doctor.controller';
import { PharmacyController } from './modules/pharmacy.controller';
import { AdminController } from './modules/admin.controller';
import { FilesController } from './modules/files.controller';
import { AppointmentService } from './modules/appointment.service';
import { QueueService } from './modules/queue.service';
import { BillingService } from './modules/billing.service';
import { PaymentsController } from './modules/payments.controller';
import { NotifyService } from './modules/notify.service';
import { MailService } from './common/mail.service';
import { RealtimeGateway, RealtimeInterceptor } from './common/realtime';
import { DecryptInterceptor } from './common/crypto';
import { DemoDatesService } from './common/demo-dates';

@Module({
  imports: [JwtModule.register({})],
  controllers: [
    AuthController,
    CatalogController,
    PatientController,
    ReceptionController,
    DoctorController,
    PharmacyController,
    AdminController,
    FilesController,
    PaymentsController,
  ],
  providers: [
    PrismaService,
    AuditService,
    AppointmentService,
    QueueService,
    BillingService,
    MailService,
    NotifyService,
    RealtimeGateway,
    DemoDatesService,
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: DecryptInterceptor },
    { provide: APP_INTERCEPTOR, useClass: RealtimeInterceptor },
  ],
})
export class AppModule {}
