-- Keep cancelled availability as history so bookings can still refer to the slot.
ALTER TABLE availability_slots ADD COLUMN cancelled_at timestamptz;

-- Only active slots reserve a tutor's time. Keep the name used by API error handling.
ALTER TABLE availability_slots
  DROP CONSTRAINT availability_slots_no_overlap,
  ADD CONSTRAINT availability_slots_no_overlap EXCLUDE USING gist (
    tutor_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (cancelled_at IS NULL);

-- Save email work in the booking transaction; the separate worker sends it later.
CREATE TABLE notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('booking_confirmed', 'booking_cancelled', 'slot_cancelled')),
  recipient_email text NOT NULL,
  appointment_id uuid NOT NULL REFERENCES appointments(id),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

-- Help the worker find due emails without scanning messages already sent or failed.
CREATE INDEX notification_outbox_due_idx
  ON notification_outbox (next_attempt_at) WHERE status = 'pending';
