-- Preserve the slot window an appointment was actually booked for, even if a
-- student cancels and the tutor later reschedules that unbooked slot.
ALTER TABLE appointments
  ADD COLUMN booked_starts_at timestamptz,
  ADD COLUMN booked_ends_at timestamptz;

UPDATE appointments AS a
SET booked_starts_at = s.starts_at,
    booked_ends_at = s.ends_at
FROM availability_slots AS s
WHERE s.id = a.slot_id
  AND (a.booked_starts_at IS NULL OR a.booked_ends_at IS NULL);

ALTER TABLE appointments
  ADD CONSTRAINT appointments_booked_window_valid CHECK (
    (booked_starts_at IS NULL AND booked_ends_at IS NULL)
    OR (booked_starts_at IS NOT NULL AND booked_ends_at IS NOT NULL AND booked_ends_at > booked_starts_at)
  );
