import type { Pool, PoolClient } from "pg";
import { inTransaction } from "../database/transaction.js";

type Database = Pool | PoolClient;

// A caller-supplied client stays in its caller's transaction; a pool opens one.
// Every availability insert takes the same tutor lock before exclusion checking.
// The exclusion constraint alone can deadlock when concurrent speculative inserts
// wait on each other. Serializing the schedule makes the loser a stable conflict.
function inScheduleTransaction<T>(db: Database, operation: (client: PoolClient) => Promise<T>): Promise<T> {
  return "release" in db ? operation(db) : inTransaction(db, operation);
}

export type TutorProfile = {
  id: string;
  displayName: string;
  bio: string;
};

export type CreateTutorProfileInput = {
  userId: string;
  displayName: string;
  bio?: string;
};

export type AvailabilitySlot = {
  id: string;
  tutorId: string;
  startsAt: string;
  endsAt: string;
};

export type CreateSlotInput = {
  tutorId: string;
  startsAt: string | Date;
  endsAt: string | Date;
};

type SlotRow = Omit<AvailabilitySlot, "startsAt" | "endsAt"> & {
  startsAt: Date;
  endsAt: Date;
};

function toSlot(row: SlotRow): AvailabilitySlot {
  // node-postgres returns timestamptz as Date; the API boundary uses UTC ISO strings.
  return {
    id: row.id,
    tutorId: row.tutorId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  };
}

export async function listTutors(db: Database): Promise<TutorProfile[]> {
  const { rows } = await db.query<TutorProfile>(
    'SELECT id, display_name AS "displayName", bio FROM tutor_profiles ORDER BY display_name, id',
  );
  return rows;
}

export async function findTutorById(db: Database, tutorId: string): Promise<TutorProfile | undefined> {
  const { rows } = await db.query<TutorProfile>(
    'SELECT id, display_name AS "displayName", bio FROM tutor_profiles WHERE id = $1',
    [tutorId],
  );
  return rows[0];
}

/** Internal authorization lookup; never add account IDs to public tutor responses. */
export async function findTutorOwnerById(db: Database, tutorId: string): Promise<string | undefined> {
  const { rows } = await db.query<{ user_id: string }>(
    "SELECT user_id FROM tutor_profiles WHERE id = $1", [tutorId],
  );
  return rows[0]?.user_id;
}

export async function findTutorByUserId(db: Database, userId: string): Promise<TutorProfile | undefined> {
  const { rows } = await db.query<TutorProfile>(
    'SELECT id, display_name AS "displayName", bio FROM tutor_profiles WHERE user_id = $1',
    [userId],
  );
  return rows[0];
}

export async function createTutorProfile(
  db: Database,
  input: CreateTutorProfileInput,
): Promise<TutorProfile | undefined> {
  const { rows } = await db.query<TutorProfile>(
    "INSERT INTO tutor_profiles (user_id, display_name, bio) " +
      "SELECT id, $2, $3 FROM users WHERE id = $1 AND role = 'tutor' " +
      'RETURNING id, display_name AS "displayName", bio',
    [input.userId, input.displayName, input.bio ?? ""],
  );
  return rows[0];
}

export async function listAvailableSlots(db: Database, tutorId: string): Promise<AvailabilitySlot[]> {
  const { rows } = await db.query<SlotRow>(
    'SELECT s.id, s.tutor_id AS "tutorId", s.starts_at AS "startsAt", s.ends_at AS "endsAt" ' +
      "FROM availability_slots s " +
      "WHERE s.tutor_id = $1 AND s.starts_at > clock_timestamp() AND s.cancelled_at IS NULL " +
      "AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND a.status = 'confirmed') " +
      "ORDER BY s.starts_at, s.id",
    [tutorId],
  );
  return rows.map(toSlot);
}

export type BookedSession = {
  appointmentId: string;
  slotId: string;
  startsAt: string;
  endsAt: string;
  status: "confirmed";
  topic: string;
  notes: string | null;
  studentEmail: string;
};

/** Confirmed, not-yet-finished sessions on one tutor's slots, soonest first. */
export async function listBookedSessions(db: Database, tutorId: string): Promise<BookedSession[]> {
  const { rows } = await db.query<Omit<BookedSession, "startsAt" | "endsAt"> & { startsAt: Date; endsAt: Date }>(
    'SELECT a.id AS "appointmentId", s.id AS "slotId", s.starts_at AS "startsAt", s.ends_at AS "endsAt", ' +
      'a.status, a.topic, a.notes, u.email AS "studentEmail" ' +
      "FROM availability_slots s " +
      "JOIN appointments a ON a.slot_id = s.id AND a.status = 'confirmed' " +
      "JOIN users u ON u.id = a.student_id " +
      "WHERE s.tutor_id = $1 AND s.ends_at > clock_timestamp() " +
      "ORDER BY s.starts_at, s.id",
    [tutorId],
  );
  return rows.map(row => ({ ...row, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() }));
}

export type LockedTutorSlot = {
  cancelled: boolean;
  started: boolean;
  booked: boolean;
};

/**
 * Locks one of this tutor's slots for the rest of the transaction.
 *
 * It is the same row lock that booking takes (appointments/repository.ts lockSlot),
 * so a tutor changing a slot and a student booking it are forced into an order.
 * The booking check runs as a separate statement after the lock, so it sees a
 * booking committed while we were waiting.
 */
export async function lockTutorSlot(
  client: PoolClient,
  tutorId: string,
  slotId: string,
): Promise<LockedTutorSlot | undefined> {
  const locked = await client.query<{ cancelled: boolean; started: boolean }>(
    'SELECT cancelled_at IS NOT NULL AS cancelled, starts_at <= clock_timestamp() AS started ' +
      "FROM availability_slots WHERE id = $1 AND tutor_id = $2 FOR UPDATE",
    [slotId, tutorId],
  );
  if (!locked.rows[0]) return undefined;
  const booked = await client.query<{ booked: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM appointments WHERE slot_id = $1 AND status = 'confirmed') AS booked",
    [slotId],
  );
  return { ...locked.rows[0], booked: booked.rows[0].booked };
}

export async function markSlotCancelled(client: PoolClient, slotId: string): Promise<void> {
  await client.query("UPDATE availability_slots SET cancelled_at = clock_timestamp() WHERE id = $1", [slotId]);
}

/** Cancels the slot's confirmed appointment, if any, and returns its ID. */
export async function cancelConfirmedAppointmentOnSlot(
  client: PoolClient,
  slotId: string,
): Promise<string | undefined> {
  const { rows } = await client.query<{ id: string }>(
    "UPDATE appointments SET status = 'cancelled', updated_at = clock_timestamp() " +
      "WHERE slot_id = $1 AND status = 'confirmed' RETURNING id",
    [slotId],
  );
  return rows[0]?.id;
}

/** Checks that a proposed timestamp is still strictly in the future on the DB clock. */
export async function isFutureDatabaseTime(client: PoolClient, timestamp: Date): Promise<boolean> {
  const { rows } = await client.query<{ is_future: boolean }>(
    "SELECT $1::timestamptz > clock_timestamp() AS is_future",
    [timestamp],
  );
  return rows[0]?.is_future === true;
}

/** The overlap constraint raises SQLSTATE 23P01 if the new times clash with another active slot. */
export async function updateSlotTimes(
  client: PoolClient,
  slotId: string,
  startsAt: Date,
  endsAt: Date,
): Promise<AvailabilitySlot> {
  const { rows } = await client.query<SlotRow>(
    "UPDATE availability_slots SET starts_at = $2, ends_at = $3 WHERE id = $1 " +
      'RETURNING id, tutor_id AS "tutorId", starts_at AS "startsAt", ends_at AS "endsAt"',
    [slotId, startsAt, endsAt],
  );
  return toSlot(rows[0]);
}

export async function findSlotById(db: Database, slotId: string): Promise<AvailabilitySlot | undefined> {
  const { rows } = await db.query<SlotRow>(
    'SELECT id, tutor_id AS "tutorId", starts_at AS "startsAt", ends_at AS "endsAt" ' +
      "FROM availability_slots WHERE id = $1",
    [slotId],
  );
  return rows[0] ? toSlot(rows[0]) : undefined;
}

export async function findSlotForUpdate(
  client: PoolClient,
  slotId: string,
): Promise<AvailabilitySlot | undefined> {
  // The caller must keep this client inside a transaction until its dependent work completes.
  const { rows } = await client.query<SlotRow>(
    'SELECT id, tutor_id AS "tutorId", starts_at AS "startsAt", ends_at AS "endsAt" ' +
      "FROM availability_slots WHERE id = $1 FOR UPDATE",
    [slotId],
  );
  return rows[0] ? toSlot(rows[0]) : undefined;
}

export async function findOwnedSlot(
  db: Database,
  userId: string,
  slotId: string,
): Promise<AvailabilitySlot | undefined> {
  const { rows } = await db.query<SlotRow>(
    'SELECT s.id, s.tutor_id AS "tutorId", s.starts_at AS "startsAt", s.ends_at AS "endsAt" ' +
      "FROM availability_slots s JOIN tutor_profiles t ON t.id = s.tutor_id " +
      "WHERE s.id = $1 AND t.user_id = $2",
    [slotId, userId],
  );
  return rows[0] ? toSlot(rows[0]) : undefined;
}

export async function createSlot(db: Database, input: CreateSlotInput): Promise<AvailabilitySlot> {
  return inScheduleTransaction(db, async client => {
    await client.query("SELECT id FROM tutor_profiles WHERE id = $1 FOR UPDATE", [input.tutorId]);
    const { rows } = await client.query<SlotRow>(
      "INSERT INTO availability_slots (tutor_id, starts_at, ends_at) VALUES ($1, $2, $3) " +
        'RETURNING id, tutor_id AS "tutorId", starts_at AS "startsAt", ends_at AS "endsAt"',
      [input.tutorId, input.startsAt, input.endsAt],
    );
    return toSlot(rows[0]);
  });
}

export async function createOwnedSlot(
  db: Database,
  userId: string,
  input: CreateSlotInput,
): Promise<AvailabilitySlot | undefined> {
  return inScheduleTransaction(db, async client => {
    const owned = await client.query(
      "SELECT id FROM tutor_profiles WHERE id = $1 AND user_id = $2 FOR UPDATE", [input.tutorId, userId],
    );
    if (owned.rowCount !== 1) return undefined;
    const { rows } = await client.query<SlotRow>(
      "INSERT INTO availability_slots (tutor_id, starts_at, ends_at) VALUES ($1, $2, $3) " +
        'RETURNING id, tutor_id AS "tutorId", starts_at AS "startsAt", ends_at AS "endsAt"',
      [input.tutorId, input.startsAt, input.endsAt],
    );
    return toSlot(rows[0]);
  });
}
