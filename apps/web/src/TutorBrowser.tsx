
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

type TutorSort = 'name-asc' | 'name-desc' | 'earliest';

type AvailabilityInfo =
  | { status: 'ready'; count: number; nextSlot: Slot | null }
  | { status: 'error' };

function summarizeAvailability(data: Slot[]): AvailabilityInfo {
  const now = Date.now();

  const futureSlots = data.filter(slot => {
    const start = Date.parse(slot.startTime);
    return Number.isFinite(start) && start > now;
  });

  const ordered = [...futureSlots].sort(
    (a, b) =>
      Date.parse(a.startTime) - Date.parse(b.startTime)
  );

  return {
    status: 'ready',
    count: ordered.length,
    nextSlot: ordered[0] ?? null
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.';
}

function AvailabilityDetails({
  info
}: {
  info?: AvailabilityInfo;
}) {
  if (!info || info.status !== 'ready') return null;

  return (
    <span className="tutor-bio">
      {info.count === 0
        ? 'No upcoming open slots'
        : `Available slots: ${info.count}`}

      {info.nextSlot && (
        <>
          {' '}· Next: {formatDay(info.nextSlot.startTime)}{' '}
          {formatTimeRange(info.nextSlot)}
        </>
      )}
    </span>
  );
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

  // NEW: Tutor search and filters
  const [searchTerm, setSearchTerm] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const [sortMode, setSortMode] =
    useState<TutorSort>('name-asc');

  const [availability, setAvailability] =
    useState<Record<string, AvailabilityInfo>>({});

  const [loadingAvailability, setLoadingAvailability] =
    useState(false);

  const [availabilityRevision, setAvailabilityRevision] =
    useState(0);

  const needsAvailability =
    onlyAvailable || sortMode === 'earliest';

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

  // NEW: Load availability for filtering and sorting.
  useEffect(() => {
    if (!needsAvailability || tutors.length === 0) return;

    let active = true;

    async function checkAvailability() {
      setLoadingAvailability(true);
      setAvailability({});

      const results = await Promise.all(
        tutors.map(async tutor => {
          try {
            const data = await getTutorSlots(tutor.id);

            return [
              tutor.id,
              summarizeAvailability(data)
            ] as const;
          } catch {
            return [
              tutor.id,
              { status: 'error' } as AvailabilityInfo
            ] as const;
          }
        })
      );

      if (active) {
        setAvailability(Object.fromEntries(results));
        setLoadingAvailability(false);
      }
    }

    void checkAvailability();

    return () => {
      active = false;
    };
  }, [needsAvailability, tutors, availabilityRevision]);

  // NEW: Search tutors by name or bio.
  const query = searchTerm.trim().toLocaleLowerCase();

  const visibleTutors = tutors
    .filter(tutor =>
      `${tutor.displayName} ${tutor.bio ?? ''}`
        .toLocaleLowerCase()
        .includes(query)
    )
    .filter(tutor => {
      if (!onlyAvailable) return true;

      const info = availability[tutor.id];

      return info?.status === 'ready' && info.count > 0;
    })
    .sort((a, b) => {
      if (sortMode === 'name-desc') {
        return b.displayName.localeCompare(a.displayName);
      }

      if (sortMode === 'earliest') {
        const firstA = availability[a.id];
        const firstB = availability[b.id];

        const timeA =
          firstA?.status === 'ready' && firstA.nextSlot
            ? Date.parse(firstA.nextSlot.startTime)
            : Number.POSITIVE_INFINITY;

        const timeB =
          firstB?.status === 'ready' && firstB.nextSlot
            ? Date.parse(firstB.nextSlot.startTime)
            : Number.POSITIVE_INFINITY;

        if (timeA !== timeB) {
          return timeA - timeB;
        }
      }

      return a.displayName.localeCompare(b.displayName);
    });

  const availabilityFailures = tutors.filter(
    tutor => availability[tutor.id]?.status === 'error'
  ).length;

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

      setAvailability(current => ({
        ...current,
        [tutor.id]: summarizeAvailability(data)
      }));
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

    // Reuse the idempotency key when retrying
    // an identical booking request.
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

          setAvailability(current => ({
            ...current,
            [selectedTutor.id]: summarizeAvailability(updated)
          }));
        } catch {
          setSlotError(
            'Booking succeeded, but slots could not be refreshed.'
          );
        }
      }
    } catch (err) {
      setBookingError(errorMessage(err));

      if (err instanceof ApiError) {
        // Definite server rejections should not
        // reuse the same idempotency key.
        if ([400, 401, 403, 404, 409].includes(err.status)) {
          setPendingAttempt(null);
        }

        if (err.status === 409 && selectedTutor) {
          setSelectedSlot(null);

          try {
            const updated = await getTutorSlots(
              selectedTutor.id
            );

            setSlots(updated);

            setAvailability(current => ({
              ...current,
              [selectedTutor.id]: summarizeAvailability(updated)
            }));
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

          {/* NEW: SEARCH AND FILTER CONTROLS */}
          <div
            style={{
              display: 'grid',
              gap: '0.75rem',
              marginBottom: '1rem'
            }}
          >
            <div className="field">
              <label htmlFor="tutor-search">
                Search tutors
              </label>

              <input
                id="tutor-search"
                type="search"
                value={searchTerm}
                placeholder="Search by name or bio"
                onChange={event =>
                  setSearchTerm(event.target.value)
                }
              />
            </div>

            <div className="field">
              <label htmlFor="tutor-sort">
                Sort by
              </label>

              <select
                id="tutor-sort"
                value={sortMode}
                onChange={event =>
                  setSortMode(
                    event.target.value as TutorSort
                  )
                }
              >
                <option value="name-asc">
                  Name A–Z
                </option>

                <option value="name-desc">
                  Name Z–A
                </option>

                <option value="earliest">
                  Earliest available
                </option>
              </select>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                cursor: 'pointer'
              }}
            >
              <input
                type="checkbox"
                checked={onlyAvailable}
                onChange={event =>
                  setOnlyAvailable(event.target.checked)
                }
              />

              Only tutors with available slots
            </label>

            {(searchTerm ||
              onlyAvailable ||
              sortMode !== 'name-asc') && (
              <button
                type="button"
                className="button-link"
                onClick={() => {
                  setSearchTerm('');
                  setOnlyAvailable(false);
                  setSortMode('name-asc');
                }}
              >
                Clear filters
              </button>
            )}
          </div>

          {/* TUTOR LOADING STATE */}
          {loading && (
            <p className="muted">
              Loading tutors...
            </p>
          )}

          {!loading && !error && tutors.length === 0 && (
            <p className="muted">
              No tutors have joined yet.
            </p>
          )}

          {/* NEW: AVAILABILITY LOADING STATE */}
          {needsAvailability && loadingAvailability && (
            <p className="muted" role="status">
              Checking tutor availability...
            </p>
          )}

          {/* NEW: AVAILABILITY ERROR HANDLING */}
          {needsAvailability &&
            !loadingAvailability &&
            availabilityFailures > 0 && (
              <div
                className="notice notice-error"
                role="alert"
              >
                <p>
                  Availability could not be checked for{' '}
                  {availabilityFailures} tutor(s).
                  Their status is unverified and may
                  be excluded by the filter.
                </p>

                <button
                  type="button"
                  className="button-link"
                  onClick={() =>
                    setAvailabilityRevision(
                      value => value + 1
                    )
                  }
                >
                  Retry availability check
                </button>
              </div>
            )}

          {/* NEW: MATCHING TUTOR COUNT */}
          {!loading &&
            !error &&
            tutors.length > 0 &&
            !(needsAvailability && loadingAvailability) && (
              <p
                className="muted"
                aria-live="polite"
              >
                Showing {visibleTutors.length} of{' '}
                {tutors.length} tutors
              </p>
            )}

          {/* NEW: NO MATCHING RESULTS */}
          {!loading &&
            !error &&
            tutors.length > 0 &&
            visibleTutors.length === 0 &&
            !(needsAvailability && loadingAvailability) && (
              <p className="muted">
                No tutors match your search or filters.
              </p>
            )}

          {/* TUTOR LIST */}
          <ul className="tutor-list">
            {!(needsAvailability && loadingAvailability) &&
              visibleTutors.map(tutor => (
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
                    onClick={() =>
                      void viewSlots(tutor)
                    }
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

                      {/* NEW: AVAILABILITY DETAILS */}
                      {needsAvailability && (
                        <AvailabilityDetails
                          info={availability[tutor.id]}
                        />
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
                Open slots with{' '}
                {selectedTutor.displayName}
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
                selectedId={
                  selectedSlot?.id ?? null
                }
                disabled={booking}
                onSelect={selectSlot}
              />
            </>
          )}

          {/* BOOKING FORM */}
          {selectedSlot && (
            <div className="booking-form">
              <h3>
                Book{' '}
                {formatDay(selectedSlot.startTime)},{' '}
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
                  {booking
                    ? 'Booking...'
                    : 'Book session'}
                </button>
              </form>
            </div>
          )}

          {/* BOOKING SUCCESS */}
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
