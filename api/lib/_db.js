import crypto from 'crypto';
import { neon } from '@neondatabase/serverless';

let schemaReady;
const now = () => new Date().toISOString();

export function sql() {
  if (!process.env.DATABASE_URL) throw Object.assign(new Error('Database is not configured.'), { status: 503 });
  return neon(process.env.DATABASE_URL);
}

export async function ensureSchema() {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    const q = sql();
    await q`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, student_id TEXT UNIQUE,
      password_hash TEXT, role TEXT NOT NULL DEFAULT 'student', nfc_uid_hmac TEXT UNIQUE,
      nfc_linked_at TIMESTAMPTZ, photo TEXT, nfc_exempt BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE TABLE IF NOT EXISTS admin_allowlist (email TEXT PRIMARY KEY, added_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`CREATE TABLE IF NOT EXISTS machines (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Available', note TEXT NOT NULL DEFAULT 'Ready to use',
      running_until TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE TABLE IF NOT EXISTS app_settings (id INTEGER PRIMARY KEY CHECK (id=1), sunday_maintenance BOOLEAN NOT NULL DEFAULT TRUE, opening_hour INTEGER NOT NULL DEFAULT 8, closing_hour INTEGER NOT NULL DEFAULT 18, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), machine_id TEXT NOT NULL REFERENCES machines(id),
      booking_date DATE NOT NULL, start_time TIME NOT NULL, status TEXT NOT NULL DEFAULT 'Confirmed',
      nfc_deadline TIMESTAMPTZ, activated_at TIMESTAMPTZ, no_show_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    // This migration keeps databases created by earlier SLWS builds compatible.
    await q`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS nfc_deadline TIMESTAMPTZ`;
    await q`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS laundry_weight NUMERIC(5,2),
      ADD COLUMN IF NOT EXISTS extra_charge INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS emergency_booking BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS emergency_fee INTEGER NOT NULL DEFAULT 0`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS one_active_machine_slot ON bookings(machine_id, booking_date, start_time) WHERE status IN ('Confirmed','Active')`;
    await q`CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS auth_method TEXT NOT NULL DEFAULT 'manual'`;
    await q`CREATE TABLE IF NOT EXISTS hardware_events (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, event_type TEXT NOT NULL, payload JSONB NOT NULL DEFAULT '{}'::jsonb, occurred_at TIMESTAMPTZ NOT NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`CREATE TABLE IF NOT EXISTS hardware_sync_state (device_id TEXT PRIMARY KEY, last_sync_at TIMESTAMPTZ, last_result TEXT, last_error TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`ALTER TABLE hardware_sync_state ADD COLUMN IF NOT EXISTS requested_revision TEXT,
      ADD COLUMN IF NOT EXISTS installed_revision TEXT, ADD COLUMN IF NOT EXISTS last_upload_at TIMESTAMPTZ`;
    await q`ALTER TABLE hardware_sync_state ADD COLUMN IF NOT EXISTS requested_schedule JSONB,
      ADD COLUMN IF NOT EXISTS installed_schedule JSONB`;
    await q`CREATE TABLE IF NOT EXISTS cycle_sessions (
      id TEXT PRIMARY KEY, booking_id TEXT UNIQUE NOT NULL REFERENCES bookings(id),
      user_id TEXT NOT NULL REFERENCES users(id), machine_id TEXT NOT NULL REFERENCES machines(id),
      device_id TEXT NOT NULL, revision TEXT NOT NULL, state TEXT NOT NULL, nonce TEXT,
      expires_at TIMESTAMPTZ NOT NULL, nfc_verified_at TIMESTAMPTZ,
      started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, start_approval JSONB, receipt JSONB,
      failure_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS one_cycle_per_machine ON cycle_sessions(machine_id)
      WHERE state IN ('scanning','authorized','running')`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS one_cycle_per_user ON cycle_sessions(user_id)
      WHERE state IN ('scanning','authorized','running')`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS one_controller_start_nonce ON cycle_sessions(device_id,nonce) WHERE nonce IS NOT NULL`;
    await q`CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY, actor_id TEXT REFERENCES users(id), event_type TEXT NOT NULL, payload JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reply_email TEXT NOT NULL,
      topic TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Open',
      delivery_status TEXT NOT NULL DEFAULT 'Pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE INDEX IF NOT EXISTS support_tickets_user_created ON support_tickets(user_id,created_at DESC)`;
    await q`INSERT INTO app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
    const currentAdmins = await q`SELECT COUNT(*)::int AS count FROM admin_allowlist`;
    if (Number(currentAdmins[0]?.count || 0) === 0) for (const email of adminEmails()) await q`INSERT INTO admin_allowlist (email) VALUES (${email}) ON CONFLICT (email) DO NOTHING`;
    await applyRequestedAdminGrant(q);
    await q`INSERT INTO machines (id,name,status,note) VALUES
      ('M01','Washing Machine','Available','Ready to use'),('M02','Washing Machine','Available','Ready to use'),('M03','Washing Machine','Available','Ready to use')
      ON CONFLICT (id) DO NOTHING`;
    const demoHash = crypto.scryptSync('student', process.env.SESSION_SECRET || process.env.OTP_SECRET || 'development-only', 64).toString('base64');
    await q`INSERT INTO users (id,email,name,student_id,password_hash,nfc_exempt) VALUES ('demo-student','student@demo.local','Demo Student','student',${demoHash},TRUE) ON CONFLICT (email) DO NOTHING`;
  })();
  return schemaReady;
}

export function adminEmails() { return (process.env.ADMIN_EMAILS || 'hanif.25bce7994@vitapstudent.ac.in,nagesh.25bce7401@vitapstudent.ac.in,nagarakshitha25bce7673@vitapstudent.ac.in').split(',').map(x => x.trim().toLowerCase()).filter(Boolean); }

// Explicit owner-requested repair. The audit marker and grant are one atomic
// statement, so retries/concurrent cold starts cannot replay the grant after
// an administrator intentionally removes it. Google verification stays required.
export async function applyRequestedAdminGrant(q) {
  const email = 'nagarakshitha25bce7673@vitapstudent.ac.in';
  const migrationId = 'migration:2026-09-07:requested-admin-grant';
  const result = await q`
    WITH migration AS (
      INSERT INTO audit_events(id,actor_id,event_type,payload)
      VALUES (${migrationId},NULL,'admin.backend_grant',${JSON.stringify({ email, reason: 'Owner-requested administrator repair' })}::jsonb)
      ON CONFLICT(id) DO NOTHING RETURNING id
    ), granted AS (
      INSERT INTO admin_allowlist(email)
      SELECT ${email} FROM migration
      ON CONFLICT(email) DO NOTHING RETURNING email
    ), promoted AS (
      UPDATE users SET role='admin',updated_at=NOW()
      WHERE LOWER(TRIM(email))=${email} AND EXISTS (SELECT 1 FROM migration)
      RETURNING id
    )
    SELECT (SELECT COUNT(*)::int FROM migration) AS applied,
      (SELECT COUNT(*)::int FROM granted) AS grants_added,
      (SELECT COUNT(*)::int FROM promoted) AS users_updated
  `;
  if (Number(result[0]?.applied) === 1) console.info('admin.backend_grant applied', {
    migrationId, grantsAdded: Number(result[0].grants_added), usersUpdated: Number(result[0].users_updated)
  });
  return result[0];
}
export const id = () => crypto.randomUUID();
export const iso = now;

/**
 * Releases reservations that have reached their NFC-link deadline.  Keeping
 * this on the server means a student cannot preserve a reservation merely by
 * closing the browser.  It is invoked by every booking, state, admin and
 * hardware-sync request; a protected cron route can invoke it as well when a
 * minute-level scheduler is enabled.
 */
export async function cancelExpiredNfcBookings() {
  await ensureSchema();
  const q = sql();
  const cancelled = await q`
    UPDATE bookings AS booking
    SET status='Cancelled', updated_at=NOW()
    FROM users AS student
    WHERE booking.user_id=student.id
      AND booking.status='Confirmed'
      AND booking.nfc_deadline IS NOT NULL
      AND booking.nfc_deadline<=NOW()
      AND student.nfc_exempt=FALSE
      AND student.nfc_uid_hmac IS NULL
    RETURNING booking.id,booking.user_id,booking.machine_id,booking.booking_date,booking.start_time
  `;
  for (const booking of cancelled) {
    await q`INSERT INTO audit_events(id,actor_id,event_type,payload) VALUES (${id()},${booking.user_id},'booking.cancelled_missing_nfc',${JSON.stringify({bookingId:booking.id,machineId:booking.machine_id,date:booking.booking_date,time:String(booking.start_time).slice(0,5)})}::jsonb)`;
  }
  return cancelled;
}
