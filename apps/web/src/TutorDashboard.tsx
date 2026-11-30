
import { useEffect, useState, type FormEvent } from 'react';

import {
  getTutors,
  getTutorSlots,
  createTutorSlot,
  listMyTutorAppointments,
  updateSlot,
  cancelSlot,
  type AuthSession,
  type Tutor,
  type Slot,
  type Appointment
} from './api';

import {
  formatDay,
  formatTime,
  formatTimeRange
} from './format';

import SlotTimetable from './SlotTimetable';

interface Props {
  session: AuthSession;
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.';
}

// Convert an ISO date to a local datetime input value.
function toLocalInput(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) return '';

  const pad = (n: number) =>
    String(n).padStart(2, '0');

  return (
    `${date.getFullYear()}-` +
    `${pad(date.getMonth() + 1)}-` +
    `${pad(date.getDate())}T` +
    `${pad(date.getHours())}:` +
    `${pad(date.getMinutes())}`
  );
}

export default function TutorDashboard({
  session
}: Props) {
  // Tutor profile
  const [tutors, setTutors] = useState<Tutor[]>([]);
  const [fallbackTutorId, setFallbackTutorId] =
    useState('');
  const [profileError, setProfileError] = useState('');

  // New server: obtain profile ID from login.
  // Old server: show fallback dropdown.
  const tutorId =
    session.user.tutorProfileId || fallbackTutorId;

  const selectedTutor = tutors.find(
    tutor => tutor.id === tutorId
  );

  // Tutor availability
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] =
    useState(true);
  const [slotsError, setSlotsError] = useState('');

  // Booked sessions
  const [appointments, setAppointments] =
    useState<Appointment[]>([]);
  const [loadingBookings, setLoadingBookings] =
    useState(true);
  const [bookingsError, setBookingsError] =
    useState('');

  // Publish form
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');

  // Edit form
  const [editingSlotId, setEditingSlotId] =
    useState<string | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');

  // Inline cancellation confirmation
  const [confirmSlotId, setConfirmSlotId] =
    useState<string | null>(null);

  // Request status
  const [saving, setSaving] = useState(false);
  const [busySlotId, setBusySlotId] =
    useState<string | null>(null);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const canChange = !saving && busySlotId === null;

  // ==========================================
  // LOAD TUTOR PROFILES
  // ==========================================

  useEffect(() => {
    let active = true;

    getTutors()
      .then(data => {
        if (active) setTutors(data);
      })
      .catch(err => {
        if (active) {
          setProfileError(errorMessage(err));
        }
      });

    return () => {
      active = false;
    };
  }, []);

  // ==========================================
  // LOAD SLOTS AND BOOKINGS
  // ==========================================

  useEffect(() => {
    if (!tutorId) return;

    let active = true;

    getTutorSlots(tutorId)
      .then(data => {
        if (active) {
          setSlots(data);
          setSlotsError('');
        }
      })
      .catch(err => {
        if (active) {
          setSlotsError(errorMessage(err));
        }
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });

    listMyTutorAppointments(session.token)
      .then(data => {
        if (active) {
          setAppointments(data);
          setBookingsError('');
        }
      })
      .catch(err => {
        if (active) {
          setBookingsError(errorMessage(err));
        }
      })
      .finally(() => {
        if (active) setLoadingBookings(false);
      });

    return () => {
      active = false;
    };
  }, [tutorId, session.token]);

  // ==========================================
  // OLD SERVER FALLBACK
  // ==========================================

  function chooseProfile(id: string) {
    setFallbackTutorId(id);
    setSlots([]);
    setAppointments([]);

    setLoadingSlots(true);
    setLoadingBookings(true);

    setSlotsError('');
    setBookingsError('');
    setError('');
    setSuccess('');

    setEditingSlotId(null);
    setConfirmSlotId(null);
  }

  // ==========================================
  // REFRESH BOTH PANELS
  // ==========================================

  async function refreshBoth() {
    if (!tutorId) return;

    const results = await Promise.allSettled([
      getTutorSlots(tutorId),
      listMyTutorAppointments(session.token)
    ]);

    const slotResult = results[0];
    const bookingResult = results[1];

    if (slotResult.status === 'fulfilled') {
      setSlots(slotResult.value);
      setSlotsError('');
    } else {
      setSlotsError(
        errorMessage(slotResult.reason)
      );
    }

    if (bookingResult.status === 'fulfilled') {
      setAppointments(bookingResult.value);
      setBookingsError('');
    } else {
      setBookingsError(
        errorMessage(bookingResult.reason)
      );
    }
  }

  // ==========================================
  // DATE VALIDATION
  // ==========================================

  function validateDates(
    startValue: string,
    endValue: string
  ): string | null {
    const start = new Date(startValue);
    const end = new Date(endValue);

    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime())
    ) {
      return 'Please enter valid dates.';
    }

    if (start.getTime() <= Date.now()) {
      return 'Start time must be in the future.';
    }

    if (end.getTime() <= start.getTime()) {
      return 'End time must be after start time.';
    }

    return null;
  }

  // ==========================================
  // CREATE AVAILABILITY
  // ==========================================

  async function handleCreateSlot(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!tutorId || !canChange) return;

    setError('');
    setSuccess('');

    const validation = validateDates(
      startTime,
      endTime
    );

    if (validation) {
      setError(validation);
      return;
    }

    setSaving(true);

    try {
      await createTutorSlot(
        tutorId,
        new Date(startTime).toISOString(),
        new Date(endTime).toISOString(),
        session.token
      );

      setSuccess(
        'Slot published successfully.'
      );

      setStartTime('');
      setEndTime('');

      await refreshBoth();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  // ==========================================
  // OPEN EDIT FORM
  // ==========================================

  function beginEditing(slot: Slot) {
    setEditingSlotId(slot.id);
    setEditStart(toLocalInput(slot.startTime));
    setEditEnd(toLocalInput(slot.endTime));

    setConfirmSlotId(null);
    setError('');
    setSuccess('');
  }

  // ==========================================
  // UPDATE EXISTING SLOT
  // ==========================================

  async function handleEditSlot(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (
      !tutorId ||
      !editingSlotId ||
      !canChange
    ) {
      return;
    }

    setError('');
    setSuccess('');

    const validation = validateDates(
      editStart,
      editEnd
    );

    if (validation) {
      setError(validation);
      return;
    }

    const slotId = editingSlotId;
    setBusySlotId(slotId);

    try {
      await updateSlot(
        session.token,
        tutorId,
        slotId,
        {
          startTime:
            new Date(editStart).toISOString(),
          endTime:
            new Date(editEnd).toISOString()
        }
      );

      setEditingSlotId(null);
      setSuccess('Slot updated successfully.');

      await refreshBoth();
    } catch (err) {
      // Displays backend errors, including HTTP 409.
      setError(errorMessage(err));
    } finally {
      setBusySlotId(null);
    }
  }

  // ==========================================
  // CANCEL SLOT
  // ==========================================

  async function handleConfirmCancel() {
    if (
      !tutorId ||
      !confirmSlotId ||
      !canChange
    ) {
      return;
    }

    const slotId = confirmSlotId;

    setError('');
    setSuccess('');
    setBusySlotId(slotId);

    try {
      await cancelSlot(
        session.token,
        tutorId,
        slotId
      );

      setConfirmSlotId(null);
      setEditingSlotId(null);

      setSuccess(
        'Slot cancelled. If it was booked, the student will be emailed.'
      );

      // Refresh both open slots and booked sessions.
      await refreshBoth();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusySlotId(null);
    }
  }

  // ==========================================
  // INLINE CONFIRMATION UI
  // ==========================================

  function renderCancelConfirmation(slotId: string) {
    if (confirmSlotId !== slotId) {
      return (
        <button
          className="button-danger"
          type="button"
          disabled={!canChange}
          onClick={() => {
            setConfirmSlotId(slotId);
            setEditingSlotId(null);
            setError('');
          }}
        >
          Cancel
        </button>
      );
    }

    return (
      <div>
        <p>
          <strong>Cancel this slot?</strong>
          {' '}
          The student will be emailed if the
          slot is already booked.
        </p>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8
          }}
        >
          <button
            className="button-danger"
            type="button"
            disabled={!canChange}
            onClick={() =>
              void handleConfirmCancel()
            }
          >
            {busySlotId === slotId
              ? 'Cancelling...'
              : 'Yes, cancel'}
          </button>

          <button
            className="button-quiet"
            type="button"
            disabled={!canChange}
            onClick={() =>
              setConfirmSlotId(null)
            }
          >
            Keep
          </button>
        </div>
      </div>
    );
  }

  // Only display active bookings.
  const bookedSessions = appointments.filter(
    appointment =>
      appointment.status.toLowerCase() ===
      'confirmed'
  );

  // ==========================================
  // PAGE UI
  // ==========================================

  return (
    <section className="tutor-dashboard">
      <header className="page-head">
        <h1>Your availability</h1>
        <p>
          Publish slots, view booked sessions,
          and manage your tutoring schedule.
        </p>
      </header>

      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      {success && (
        <p className="notice notice-success" role="status">
          {success}
        </p>
      )}

      <div className="split">
        {/* PUBLISH SLOT PANEL */}
        <div className="panel">
          <h2>Publish a slot</h2>

          {profileError && (
            <p
              className="notice notice-error"
              role="alert"
            >
              {profileError}
            </p>
          )}

          {session.user.tutorProfileId ? (
            <p className="hint">
              Signed in as{' '}
              {selectedTutor?.displayName ||
                session.user.email}.
              Your profile is selected automatically.
            </p>
          ) : (
            <div className="field">
              <label htmlFor="tutor-profile">
                Your tutor profile
              </label>

              <select
                id="tutor-profile"
                value={fallbackTutorId}
                onChange={event =>
                  chooseProfile(event.target.value)
                }
              >
                <option value="">
                  Choose your profile (old server)
                </option>

                {tutors.map(tutor => (
                  <option
                    key={tutor.id}
                    value={tutor.id}
                  >
                    {tutor.displayName}
                  </option>
                ))}
              </select>

              <p className="hint">
                This dropdown is only for older
                servers. The API still verifies
                that the profile belongs to you.
              </p>
            </div>
          )}

          {tutorId && (
            <form onSubmit={handleCreateSlot}>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="startTime">
                    Starts
                  </label>

                  <input
                    id="startTime"
                    type="datetime-local"
                    value={startTime}
                    onChange={event =>
                      setStartTime(event.target.value)
                    }
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="endTime">
                    Ends
                  </label>

                  <input
                    id="endTime"
                    type="datetime-local"
                    value={endTime}
                    onChange={event =>
                      setEndTime(event.target.value)
                    }
                    required
                  />
                </div>
              </div>

              <button
                className="button-primary"
                type="submit"
                disabled={!canChange}
              >
                {saving
                  ? 'Publishing...'
                  : 'Publish slot'}
              </button>
            </form>
          )}
        </div>

        {/* OPEN SLOTS PANEL */}
        <div className="panel">
          <h2>Your open slots</h2>

          {!tutorId && (
            <p className="muted">
              Select your tutor profile
              to see available slots.
            </p>
          )}

          {tutorId && loadingSlots && (
            <p className="muted">
              Loading open slots...
            </p>
          )}

          {slotsError && (
            <p
              className="notice notice-error"
              role="alert"
            >
              {slotsError}
            </p>
          )}

          {tutorId &&
            !loadingSlots &&
            !slotsError &&
            slots.length === 0 && (
              <p className="muted">
                Nothing open yet.
                Publish your first slot.
              </p>
            )}

          {tutorId &&
            !loadingSlots &&
            !slotsError &&
            slots.length > 0 && (
              <>
                <SlotTimetable slots={slots} />

                <h3>Manage open slots</h3>

                <ul
                  style={{
                    listStyle: 'none',
                    padding: 0
                  }}
                >
                  {slots.map(slot => (
                    <li
                      key={slot.id}
                      style={{
                        padding: '14px 0',
                        borderBottom:
                          '1px solid var(--line)'
                      }}
                    >
                      <p>
                        <strong>
                          {formatDay(slot.startTime)}
                        </strong>
                        {' — '}
                        {formatTimeRange(slot)}
                      </p>

                      {editingSlotId === slot.id ? (
                        <form onSubmit={handleEditSlot}>
                          <div className="field-row">
                            <div className="field">
                              <label
                                htmlFor={`edit-start-${slot.id}`}
                              >
                                New start
                              </label>

                              <input
                                id={`edit-start-${slot.id}`}
                                type="datetime-local"
                                value={editStart}
                                onChange={event =>
                                  setEditStart(
                                    event.target.value
                                  )
                                }
                                required
                              />
                            </div>

                            <div className="field">
                              <label
                                htmlFor={`edit-end-${slot.id}`}
                              >
                                New end
                              </label>

                              <input
                                id={`edit-end-${slot.id}`}
                                type="datetime-local"
                                value={editEnd}
                                onChange={event =>
                                  setEditEnd(
                                    event.target.value
                                  )
                                }
                                required
                              />
                            </div>
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              gap: 8,
                              flexWrap: 'wrap'
                            }}
                          >
                            <button
                              className="button-primary"
                              type="submit"
                              disabled={!canChange}
                            >
                              {busySlotId === slot.id
                                ? 'Saving...'
                                : 'Save changes'}
                            </button>

                            <button
                              className="button-quiet"
                              type="button"
                              disabled={!canChange}
                              onClick={() =>
                                setEditingSlotId(null)
                              }
                            >
                              Keep original
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div
                          style={{
                            display: 'flex',
                            gap: 8,
                            flexWrap: 'wrap',
                            alignItems: 'center'
                          }}
                        >
                          {confirmSlotId !== slot.id && (
                            <button
                              className="button-quiet"
                              type="button"
                              disabled={!canChange}
                              onClick={() =>
                                beginEditing(slot)
                              }
                            >
                              Edit
                            </button>
                          )}

                          {renderCancelConfirmation(
                            slot.id
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
        </div>
      </div>

      {/* BOOKED SESSIONS PANEL */}
      <div
        className="panel"
        style={{ marginTop: 24 }}
      >
        <h2>Booked sessions</h2>

        {!tutorId && (
          <p className="muted">
            Select your tutor profile to view bookings.
          </p>
        )}

        {tutorId && loadingBookings && (
          <p className="muted">
            Loading booked sessions...
          </p>
        )}

        {bookingsError && (
          <p
            className="notice notice-error"
            role="alert"
          >
            {bookingsError}
          </p>
        )}

        {tutorId &&
          !loadingBookings &&
          !bookingsError &&
          bookedSessions.length === 0 && (
            <p className="muted">
              No one has booked yet.
            </p>
          )}

        {tutorId &&
          !loadingBookings &&
          !bookingsError &&
          bookedSessions.length > 0 && (
            <ul
              style={{
                listStyle: 'none',
                padding: 0
              }}
            >
              {bookedSessions.map(appointment => (
                <li
                  key={appointment.appointmentId}
                  style={{
                    padding: '16px 0',
                    borderBottom:
                      '1px solid var(--line)'
                  }}
                >
                  <p>
                    <strong>
                      {appointment.startTime
                        ? formatDay(
                            appointment.startTime
                          )
                        : 'Session date unavailable'}
                    </strong>

                    {appointment.startTime &&
                      appointment.endTime && (
                        <>
                          {' — '}
                          {formatTime(
                            appointment.startTime
                          )}
                          {' to '}
                          {formatTime(
                            appointment.endTime
                          )}
                        </>
                      )}
                  </p>

                  <p>
                    <strong>Student:</strong>
                    {' '}
                    {appointment.studentEmail ||
                      'Email not provided'}
                  </p>

                  <p>
                    <strong>Topic:</strong>
                    {' '}
                    {appointment.topic}
                  </p>

                  <p>
                    <strong>Notes:</strong>
                    {' '}
                    {appointment.notes || 'None'}
                  </p>

                  <p>
                    <strong>Status:</strong>
                    {' '}Booked
                  </p>

                  {renderCancelConfirmation(
                    appointment.slotId
                  )}
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}
