/**
 * Transactional slot changes made by a tutor.
 *
 * The team tutor service (team-api/services/tutors.service.ts) checks the
 * caller's role, the request and slot ownership first. These functions then do
 * the change in one PostgreSQL transaction, holding the slot's row lock.
 */
import type { Pool } from "pg";

import { inTransaction } from "../database/transaction.js";
import { enqueueNotification } from "../notifications/outbox.js";
import {
  type AvailabilitySlot,
  cancelConfirmedAppointmentOnSlot,
  isFutureDatabaseTime,
  lockTutorSlot,
  markSlotCancelled,
  updateSlotTimes,
} from "./repository.js";

export type CancelSlotResult = "cancelled" | "already_cancelled" | "not_found" | "started";
export type RescheduleSlotResult = AvailabilitySlot | "not_found" | "started" | "booked" | "overlap" | "past_start";

export async function cancelTutorSlot(pool: Pool, tutorId: string, slotId: string): Promise<CancelSlotResult> {
  return inTransaction(pool, async client => {
    const slot = await lockTutorSlot(client, tutorId, slotId);
    if (!slot) return "not_found";
    // Repeating a cancel is safe and sends no second email.
    if (slot.cancelled) return "already_cancelled";
    if (slot.started) return "started";

    await markSlotCancelled(client, slotId);
    const appointmentId = await cancelConfirmedAppointmentOnSlot(client, slotId);
    if (appointmentId) {
      // Same transaction: the student's booking is cancelled and the email is
      // queued together, or neither happens. The worker sends it later.
      await enqueueNotification(client, { kind: "slot_cancelled", appointmentId });
    }
    return "cancelled";
  });
}

export async function rescheduleTutorSlot(
  pool: Pool,
  tutorId: string,
  slotId: string,
  startsAt: Date,
  endsAt: Date,
): Promise<RescheduleSlotResult> {
  try {
    return await inTransaction(pool, async client => {
      const slot = await lockTutorSlot(client, tutorId, slotId);
      if (!slot || slot.cancelled) return "not_found";
      if (slot.started) return "started";
      // Re-verify the proposed new start time against PostgreSQL's clock after acquiring the lock.
      if (!await isFutureDatabaseTime(client, startsAt)) return "past_start";
      // A booked session can't move under the student; cancel it instead.
      if (slot.booked) return "booked";
      return updateSlotTimes(client, slotId, startsAt, endsAt);
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23P01") return "overlap";
    throw error;
  }
}
