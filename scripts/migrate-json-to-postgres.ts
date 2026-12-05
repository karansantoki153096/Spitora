import path from 'node:path';
import dotenv from 'dotenv';
import { FileStorageRepository } from '../server/fileRepository.ts';
import { PostgresStorageRepository } from '../server/postgresRepository.ts';
import { hasPostgresConfig } from '../server/config.ts';
import type { AppSettings } from '../server/repository.ts';

dotenv.config();

async function main() {
  if (!hasPostgresConfig(process.env)) {
    throw new Error(
      'DATABASE_URL (or PGHOST) must be set before migrating JSON data to PostgreSQL.'
    );
  }

  const dataDir = process.env.DATA_DIR?.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : path.resolve(import.meta.dirname, '..', 'data');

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

  const fileRepo = new FileStorageRepository({ dataDir, defaultSettings });
  const pgRepo = new PostgresStorageRepository({
    env: process.env,
    defaultSettings,
  });

  await fileRepo.init();
  await pgRepo.init();

  try {
    // 1. Users
    const users = await fileRepo.getUsers();
    if (users.length > 0) {
      await pgRepo.withUsersLock(async (existing, save) => {
        const byId = new Map(existing.map((u) => [u.id, u]));
        for (const u of users) {
          byId.set(u.id, u);
        }
        await save(Array.from(byId.values()));
      });
    }

    // 2. Trips + member QR images
    const trips = await fileRepo.getAllTrips();
    let qrCount = 0;
    for (const trip of trips) {
      const existing = await pgRepo.getTripById(trip.id);
      if (!existing) {
        await pgRepo.createTrip(trip);
      }
      for (const member of trip.members) {
        const qr = await fileRepo.getMemberQr(trip.id, member.id);
        if (qr) {
          await pgRepo.putMemberQr(trip.id, member.id, qr.mimeType, qr.buffer);
          qrCount += 1;
        }
      }
    }

    // 3. Support tickets
    const tickets = await fileRepo.getSupportTickets();
    const existingTickets = new Set(
      (await pgRepo.getSupportTickets()).map((t) => t.id)
    );
    let migratedTickets = 0;
    for (const ticket of tickets) {
      if (!existingTickets.has(ticket.id)) {
        await pgRepo.createSupportTicket(ticket);
        migratedTickets += 1;
      }
    }

    // 4. Admins
    const adminId = process.env.ADMIN_ID?.trim() || 'admin';
    const admins = await fileRepo.ensureAdmins({
      adminId,
      envAdminPassword: process.env.ADMIN_PASSWORD,
    });
    if (admins.length > 0) {
      await pgRepo.withAdminsLock(
        { adminId, envAdminPassword: process.env.ADMIN_PASSWORD },
        async (existing, save) => {
          const byId = new Map(existing.map((a) => [a.id, a]));
          for (const a of admins) {
            byId.set(a.id, a);
          }
          await save(Array.from(byId.values()));
        }
      );
    }

    // 5. Settings
    const settings = await fileRepo.getSettings();
    await pgRepo.withSettingsLock(async (_cur, save) => {
      await save(settings);
    });

    // 6. Admin audit logs
    const auditLogs = await fileRepo.getAdminAuditLogs(500);
    const existingLogIds = new Set(
      (await pgRepo.getAdminAuditLogs(500)).map((l) => l.id)
    );
    let migratedLogs = 0;
    for (const entry of [...auditLogs].reverse()) {
      if (!existingLogIds.has(entry.id)) {
        await pgRepo.appendAdminAuditLog(entry);
        migratedLogs += 1;
      }
    }

    console.log(
      `Migration complete from ${dataDir}: ${users.length} users, ${trips.length} trips, ${qrCount} QR images, ${migratedTickets} new tickets, ${admins.length} admins, ${migratedLogs} audit logs.`
    );
  } finally {
    await fileRepo.close();
    await pgRepo.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
