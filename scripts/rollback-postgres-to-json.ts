import path from 'node:path';
import dotenv from 'dotenv';
import { FileStorageRepository } from '../server/fileRepository.ts';
import { PostgresStorageRepository } from '../server/postgresRepository.ts';
import { hasPostgresConfig } from '../server/config.ts';
import type { AppSettings } from '../server/repository.ts';

dotenv.config();

/**
 * Safe rollback / backup export script:
 * Exports all PostgreSQL records (users, trips, QR images, support tickets,
 * admins, settings, and admin audit logs) to a clean JSON directory without
 * deleting anything from PostgreSQL.
 *
 * Usage:
 *   DATABASE_URL=postgres://... BACKUP_DIR=./data-rollback npx tsx scripts/rollback-postgres-to-json.ts
 */
async function main() {
  if (!hasPostgresConfig(process.env)) {
    throw new Error(
      'DATABASE_URL (or PGHOST) must be set to export PostgreSQL data for rollback or backup.'
    );
  }

  const targetDir = process.env.BACKUP_DIR?.trim()
    ? path.resolve(process.env.BACKUP_DIR.trim())
    : path.resolve(
        import.meta.dirname,
        '..',
        `data-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
      );

  const defaultSettings = (): AppSettings => ({
    supportEmail: process.env.SUPPORT_EMAIL?.trim() || '',
    supportPhone: process.env.SUPPORT_PHONE?.trim() || '',
    requireProfilePhotoOnSignup: true,
    defaultAppLockMinutes: 5,
    userSessionDurationHours: 168,
    adminSessionDurationHours: 12,
    allowNewSignups: true,
    maintenanceMode: false,
    maintenanceMessage: '',
    updatedAt: new Date().toISOString(),
  });

  const pgRepo = new PostgresStorageRepository({
    env: process.env,
    defaultSettings,
  });
  const fileRepo = new FileStorageRepository({
    dataDir: targetDir,
    defaultSettings,
  });

  await pgRepo.init();
  await fileRepo.init();

  try {
    const users = await pgRepo.getUsers();
    await fileRepo.withUsersLock(async (_cur, save) => {
      await save(users);
    });

    const trips = await pgRepo.getAllTrips();
    let qrCount = 0;
    for (const trip of trips) {
      await fileRepo.createTrip(trip);
      for (const member of trip.members) {
        const qr = await pgRepo.getMemberQr(trip.id, member.id);
        if (qr) {
          await fileRepo.putMemberQr(trip.id, member.id, qr.mimeType, qr.buffer);
          qrCount += 1;
        }
      }
    }

    const tickets = await pgRepo.getSupportTickets();
    for (const ticket of [...tickets].reverse()) {
      await fileRepo.createSupportTicket(ticket);
    }

    const adminId = process.env.ADMIN_ID?.trim() || 'admin';
    const admins = await pgRepo.ensureAdmins({ adminId });
    if (admins.length > 0) {
      await fileRepo.withAdminsLock({ adminId }, async (_cur, save) => {
        await save(admins);
      });
    }

    const settings = await pgRepo.getSettings();
    await fileRepo.withSettingsLock(async (_cur, save) => {
      await save(settings);
    });

    const logs = await pgRepo.getAdminAuditLogs(500);
    for (const entry of [...logs].reverse()) {
      await fileRepo.appendAdminAuditLog(entry);
    }

    console.log(
      `Rollback/backup export complete to ${targetDir}: ${users.length} users, ${trips.length} trips, ${qrCount} QR images, ${tickets.length} tickets, ${admins.length} admins, ${logs.length} audit logs.`
    );
  } finally {
    await pgRepo.close();
    await fileRepo.close();
  }
}

main().catch((err) => {
  console.error(
    'Rollback export failed:',
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
