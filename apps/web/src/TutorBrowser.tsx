
import { useEffect, useState, type FormEvent } from 'react';

import {
  getTutors,
  getTutorSlots,
  bookAppointment,
  ApiError,
  type AuthSession,
  type Tutor,
  type Slot
} from './api';

import { formatDay, formatTimeRange } from './format';
import SlotTimetable from './SlotTimetable';

interface Props {
  session: AuthSession;
  onViewAppointments?: () => void;
}

interface BookingAttempt {
  slotId: string;
  topic: string;
  notes: string;
  key: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.';
}

export default function TutorBrowser({
  session,
  onViewAppointments
}: Props) {
  const [tutors, setTutors] = useState<Tutor[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);

  const [selectedTutor, setSelectedTutor] =
    useState<Tutor | null>(null);

  const [selectedSlot, setSelectedSlot] =
    useState<Slot | null>(null);

  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [booking, setBooking] = useState(false);

  const [error, setError] = useState('');
  const [slotError, setSlotError] = useState('');
  const [bookingError, setBookingError] = useState('');
  const [bookingSuccess, setBookingSuccess] = useState('');

  const [pendingAttempt, setPendingAttempt] =
    useState<BookingAttempt | null>(null);

  // Load tutors from the real backend.
  useEffect(() => {
    let active = true;

    getTutors()
      .then(data => {
        if (active) setTutors(data);
      })
      .catch(err => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Load slots for the selected tutor.
  async function viewSlots(tutor: Tutor) {
    setSelectedTutor(tutor);
    setSelectedSlot(null);
    setSlots([]);

    setSlotError('');
    setBookingError('');
    setBookingSuccess('');
    setPendingAttempt(null);
    setLoadingSlots(true);

    try {
      const data = await getTutorSlots(tutor.id);
      setSlots(data);
    } catch (err) {
      setSlotError(errorMessage(err));
    } finally {
      setLoadingSlots(false);
    }
  }

  // Select an available slot.
  function selectSlot(slot: Slot) {
    setSelectedSlot(slot);
    setTopic('');
    setNotes('');

    setBookingError('');
    setBookingSuccess('');
    setPendingAttempt(null);
  }

  // Book the selected slot.
  async function handleBooking(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!selectedSlot || booking) return;

    setBookingError('');
    setBookingSuccess('');

    const cleanTopic = topic.trim();

    if (!cleanTopic || cleanTopic.length > 200) {
      setBookingError(
        'Topic must contain 1 to 200 characters.'
      );
      return;
    }

    if (notes.length > 4000) {
      setBookingError(
        'Notes must not exceed 4000 characters.'
      );
      return;
    }

    // Reuse the key when retrying an identical request.
    // This prevents duplicate bookings from request retries.
    const attempt: BookingAttempt =
      pendingAttempt &&
      pendingAttempt.slotId === selectedSlot.id &&
      pendingAttempt.topic === cleanTopic &&
      pendingAttempt.notes === notes
        ? pendingAttempt
        : {
            slotId: selectedSlot.id,
            topic: cleanTopic,
            notes,
            key: crypto.randomUUID()
          };

    setPendingAttempt(attempt);
    setBooking(true);

    try {
      const result = await bookAppointment(
        attempt.slotId,
        attempt.topic,
        attempt.notes,
        session.token,
        attempt.key
      );

      setBookingSuccess(
        `Session booked. Reference ${result.appointmentId.slice(0, 8)}.`
      );

      setSelectedSlot(null);
      setPendingAttempt(null);
      setTopic('');
      setNotes('');

      if (selectedTutor) {
        try {
          const updated = await getTutorSlots(
            selectedTutor.id
          );
          setSlots(updated);
        } catch {
          setSlotError(
            'Booking succeeded, but slots could not be refreshed.'
          );
        }
      }
    } catch (err) {
      setBookingError(errorMessage(err));

      if (err instanceof ApiError) {
        // Definite server rejections should not reuse
        // the same idempotency key on a new attempt.
        if ([400, 401, 403, 404, 409].includes(err.status)) {
          setPendingAttempt(null);
        }

        if (err.status === 409 && selectedTutor) {
          setSelectedSlot(null);

          try {
            setSlots(
              await getTutorSlots(selectedTutor.id)
            );
          } catch {
            setSlotError(
              'Could not refresh available slots.'
            );
          }
        }
      }
    } finally {
      setBooking(false);
    }
  }

  return (
    <section className="tutor-browser">
      <header className="page-head">
        <h1>Find a tutor</h1>
        <p>
          Choose a tutor, then pick one of their open slots.
        </p>
      </header>

      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      <div className="split split-rail">
        {/* TUTOR LIST */}
        <div className="panel">
          <h2>Tutors</h2>

          {loading && (
            <p className="muted">Loading tutors...</p>
          )}

          {!loading && !error && tutors.length === 0 && (
            <p className="muted">
              No tutors have joined yet.
            </p>
          )}

          <ul className="tutor-list">
            {tutors.map(tutor => (
              <li key={tutor.id}>
                <button
                  type="button"
                  className={
                    selectedTutor?.id === tutor.id
                      ? 'tutor-row active'
                      : 'tutor-row'
                  }
                  aria-pressed={
                    selectedTutor?.id === tutor.id
                  }
                  disabled={loadingSlots || booking}
                  onClick={() => void viewSlots(tutor)}
                >
                  <span
                    className="avatar"
                    aria-hidden="true"
                  >
                    {tutor.displayName
                      .trim()
                      .charAt(0)
                      .toUpperCase()}
                  </span>

                  <span className="tutor-text">
                    <span className="tutor-name">
                      {tutor.displayName}
                    </span>

                    {tutor.bio && (
                      <span className="tutor-bio">
                        {tutor.bio}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* AVAILABLE SLOTS */}
        <div className="panel">
          {!selectedTutor && (
            <div className="empty">
              <h2>Open slots</h2>
              <p className="muted">
                Select a tutor to see their availability.
              </p>
            </div>
          )}

          {selectedTutor && (
            <>
              <h2>
                Open slots with {selectedTutor.displayName}
              </h2>

              {loadingSlots && (
                <p className="muted">
                  Loading open slots...
                </p>
              )}

              {slotError && (
                <p
                  className="notice notice-error"
                  role="alert"
                >
                  {slotError}
                </p>
              )}

              {!loadingSlots &&
                !slotError &&
                slots.length === 0 && (
                  <p className="muted">
                    No open slots are available.
                  </p>
                )}

              <SlotTimetable
                slots={slots}
                selectedId={selectedSlot?.id ?? null}
                disabled={booking}
                onSelect={selectSlot}
              />
            </>
          )}

          {/* BOOKING FORM */}
          {selectedSlot && (
            <div className="booking-form">
              <h3>
                Book {formatDay(selectedSlot.startTime)},{' '}
                {formatTimeRange(selectedSlot)}
              </h3>

              <form onSubmit={handleBooking}>
                <div className="field">
                  <label htmlFor="booking-topic">
                    Session topic
                  </label>

                  <input
                    id="booking-topic"
                    type="text"
                    value={topic}
                    maxLength={200}
                    placeholder="Integration by parts"
                    onChange={event =>
                      setTopic(event.target.value)
                    }
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="booking-notes">
                    Notes (optional)
                  </label>

                  <textarea
                    id="booking-notes"
                    value={notes}
                    maxLength={4000}
                    rows={3}
                    onChange={event =>
                      setNotes(event.target.value)
                    }
                    placeholder="What should the tutor know?"
                  />
                </div>

                {bookingError && (
                  <p
                    className="notice notice-error"
                    role="alert"
                  >
                    {bookingError}
                  </p>
                )}

                <button
                  className="button-primary"
                  type="submit"
                  disabled={booking}
                >
                  {booking ? 'Booking...' : 'Book session'}
                </button>
              </form>
            </div>
          )}

          {/* BOOKING SUCCESS AND EMAIL MESSAGE */}
          {bookingSuccess && (
            <div
              className="notice notice-success"
              role="status"
            >
              <p>{bookingSuccess}</p>

              <p>
                A confirmation email is on its way.
              </p>

              {onViewAppointments && (
                <button
                  className="button-link"
                  type="button"
                  onClick={onViewAppointments}
                >
                  View my appointments
                </button>
              )}
            </div>
          )}

          {!selectedSlot && bookingError && (
            <p
              className="notice notice-error"
              role="alert"
            >
              {bookingError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
