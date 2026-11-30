
import {
  useCallback,
  useEffect,
  useState
} from 'react';

import {
  getMyAppointments,
  cancelAppointment,
  type AuthSession,
  type Appointment
} from './api';

import { formatDay, formatTime } from './format';

interface Props {
  session: AuthSession;
}

type AppointmentFilter =
  | 'all'
  | 'confirmed'
  | 'cancelled'
  | 'upcoming';

type SortMode =
  | 'status'
  | 'topic'
  | 'date-asc'
  | 'date-desc';

function getSessionTimestamp(
  appointment: Appointment
): number | null {
  if (!appointment.startTime) {
    return null;
  }

  const timestamp = Date.parse(
    appointment.startTime
  );

  return Number.isFinite(timestamp)
    ? timestamp
    : null;
}

function getStatus(
  appointment: Appointment
): string {
  return String(appointment.status).toLowerCase();
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.';
}

export default function MyAppointments({
  session
}: Props) {
  const [appointments, setAppointments] =
    useState<Appointment[]>([]);

  const [loading, setLoading] = useState(true);

  const [cancellingId, setCancellingId] =
    useState<string | null>(null);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // NEW: Search and filter state.
  const [searchTerm, setSearchTerm] = useState('');

  const [statusFilter, setStatusFilter] =
    useState<AppointmentFilter>('all');

  const [sortMode, setSortMode] =
    useState<SortMode>('status');

  // Current time is updated outside render.
  // This fixes react-hooks/purity errors.
  const [now, setNow] =
    useState<number | null>(null);

  useEffect(() => {
    const updateTime = () => {
      setNow(Date.now());
    };

    const initialTimer = window.setTimeout(
      updateTime,
      0
    );

    const interval = window.setInterval(
      updateTime,
      60_000
    );

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, []);

  // Refresh appointments from the backend.
  const loadAppointments = useCallback(
    async () => {
      setLoading(true);
      setError('');

      try {
        const data = await getMyAppointments(
          session.token
        );

        setAppointments(data);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [session.token]
  );

  // Initial appointment loading.
  useEffect(() => {
    let active = true;

    getMyAppointments(session.token)
      .then(data => {
        if (active) {
          setAppointments(data);
        }
      })
      .catch(err => {
        if (active) {
          setError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [session.token]);

  // Cancel an appointment through the API.
  async function handleCancel(
    appointmentId: string
  ) {
    if (cancellingId) return;

    setError('');
    setSuccess('');
    setCancellingId(appointmentId);

    try {
      await cancelAppointment(
        appointmentId,
        session.token
      );

      // Immediately update the interface.
      setAppointments(current =>
        current.map(item =>
          item.appointmentId === appointmentId
            ? {
                ...item,
                status: 'cancelled'
              }
            : item
        )
      );

      setSuccess(
        'Session cancelled. The slot is open again.'
      );

      // Refresh records from the backend.
      try {
        const updated = await getMyAppointments(
          session.token
        );

        setAppointments(updated);
      } catch {
        setError(
          'Cancellation succeeded, but the list could not be refreshed.'
        );
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setCancellingId(null);
    }
  }

  // NEW: Dashboard statistics.
  const totalCount = appointments.length;

  const confirmedCount = appointments.filter(
    appointment =>
      getStatus(appointment) === 'confirmed'
  ).length;

  const cancelledCount = appointments.filter(
    appointment =>
      getStatus(appointment) === 'cancelled'
  ).length;

  const hasSessionDates = appointments.some(
    appointment =>
      getSessionTimestamp(appointment) !== null
  );

  const upcomingCount = appointments.filter(
    appointment => {
      if (getStatus(appointment) !== 'confirmed') {
        return false;
      }

      const timestamp =
        getSessionTimestamp(appointment);

      return (
        now !== null &&
        timestamp !== null &&
        timestamp > now
      );
    }
  ).length;

  // NEW: Appointment search.
  const query = searchTerm
    .trim()
    .toLocaleLowerCase();

  const filteredAppointments = appointments.filter(
    appointment => {
      const searchableText = [
        appointment.topic,
        appointment.notes ?? '',
        appointment.tutorDisplayName ?? '',
        appointment.appointmentId,
        appointment.slotId
      ]
        .join(' ')
        .toLocaleLowerCase();

      const matchesSearch =
        searchableText.includes(query);

      const status = getStatus(appointment);

      let matchesStatus = true;

      if (statusFilter === 'confirmed') {
        matchesStatus = status === 'confirmed';
      }

      if (statusFilter === 'cancelled') {
        matchesStatus = status === 'cancelled';
      }

      if (statusFilter === 'upcoming') {
        const timestamp =
          getSessionTimestamp(appointment);

        matchesStatus =
          status === 'confirmed' &&
          now !== null &&
          timestamp !== null &&
          timestamp > now;
      }

      return matchesSearch && matchesStatus;
    }
  );

  // NEW: Appointment sorting.
  const ordered = [...filteredAppointments].sort(
    (a, b) => {
      if (sortMode === 'topic') {
        return a.topic.localeCompare(b.topic);
      }

      if (
        sortMode === 'date-asc' ||
        sortMode === 'date-desc'
      ) {
        const dateA = getSessionTimestamp(a);
        const dateB = getSessionTimestamp(b);

        // Records without session dates go last.
        if (dateA === null && dateB === null) {
          return 0;
        }

        if (dateA === null) return 1;
        if (dateB === null) return -1;

        return sortMode === 'date-asc'
          ? dateA - dateB
          : dateB - dateA;
      }

      // Default sorting: Confirmed first.
      return (
        Number(getStatus(a) !== 'confirmed') -
        Number(getStatus(b) !== 'confirmed')
      );
    }
  );

  const filtersActive =
    searchTerm !== '' ||
    statusFilter !== 'all' ||
    sortMode !== 'status';

  function clearFilters() {
    setSearchTerm('');
    setStatusFilter('all');
    setSortMode('status');
  }

  // NEW: Dashboard statistics.
  const dashboardStats = [
    {
      label: 'Total appointments',
      value: totalCount
    },
    {
      label: 'Confirmed',
      value: confirmedCount
    },
    {
      label: 'Cancelled',
      value: cancelledCount
    },
    {
      label: 'Upcoming (dated)',
      value: upcomingCount
    }
  ];

  const filterOptions: {
    value: AppointmentFilter;
    label: string;
    count: number;
  }[] = [
    {
      value: 'all',
      label: 'All',
      count: totalCount
    },
    {
      value: 'confirmed',
      label: 'Confirmed',
      count: confirmedCount
    },
    {
      value: 'cancelled',
      label: 'Cancelled',
      count: cancelledCount
    },
    {
      value: 'upcoming',
      label: 'Upcoming',
      count: upcomingCount
    }
  ];

  return (
    <section className="appointments-section">
      {/* PAGE HEADER */}
      <header className="page-head page-head-row">
        <div>
          <h1>My appointments</h1>

          <p>
            Manage your booked sessions and
            view your appointment history.
          </p>
        </div>

        <button
          type="button"
          className="button-quiet"
          disabled={
            loading || cancellingId !== null
          }
          onClick={() => {
            setSuccess('');
            void loadAppointments();
          }}
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </header>

      {/* ERROR MESSAGE */}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      {/* SUCCESS MESSAGE */}
      {success && (
        <p
          className="notice notice-success"
          role="status"
        >
          {success}
        </p>
      )}

      {loading && (
        <p className="muted">
          Loading your appointments...
        </p>
      )}

      {/* NEW: DASHBOARD STATISTICS */}
      {!loading && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns:
              'repeat(4, minmax(0, 1fr))',
            gap: '0.75rem',
            marginBottom: '1.25rem'
          }}
        >
          {dashboardStats.map(stat => (
            <div
              key={stat.label}
              className="panel"
              style={{
                padding: '1rem',
                minWidth: 0
              }}
            >
              <p
                className="muted"
                style={{
                  fontSize: '0.85rem',
                  marginBottom: '0.5rem'
                }}
              >
                {stat.label}
              </p>

              <strong
                style={{
                  fontSize: '1.8rem',
                  lineHeight: 1.2
                }}
              >
                {stat.value}
              </strong>
            </div>
          ))}
        </div>
      )}

      {/* NEW: SEARCH AND FILTERS */}
      {!loading && appointments.length > 0 && (
        <div
          className="panel"
          style={{
            padding: '1.25rem',
            marginBottom: '1.25rem'
          }}
        >
          <h2 style={{ marginBottom: '1rem' }}>
            Find appointments
          </h2>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                'minmax(0, 1fr) minmax(220px, 280px)',
              gap: '1rem',
              marginBottom: '1rem'
            }}
          >
            {/* SEARCH */}
            <div className="field">
              <label htmlFor="appointment-search">
                Search appointments
              </label>

              <input
                id="appointment-search"
                type="search"
                value={searchTerm}
                placeholder="Search topic, tutor, or reference"
                onChange={event =>
                  setSearchTerm(event.target.value)
                }
              />
            </div>

            {/* SORT BY */}
            <div className="field">
              <label htmlFor="appointment-sort">
                Sort by
              </label>

              <select
                id="appointment-sort"
                value={sortMode}
                onChange={event => {
                  const value = event.target.value;

                  if (
                    value === 'status' ||
                    value === 'topic' ||
                    value === 'date-asc' ||
                    value === 'date-desc'
                  ) {
                    setSortMode(value);
                  }
                }}
              >
                <option value="status">
                  Confirmed first
                </option>

                <option value="topic">
                  Topic A–Z
                </option>

                <option
                  value="date-asc"
                  disabled={!hasSessionDates}
                >
                  Session date: earliest first
                </option>

                <option
                  value="date-desc"
                  disabled={!hasSessionDates}
                >
                  Session date: latest first
                </option>
              </select>
            </div>
          </div>

          {/* STATUS FILTER BUTTONS */}
          <div
            role="group"
            aria-label="Filter appointments by status"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '0.5rem',
              marginBottom: '1rem'
            }}
          >
            {filterOptions.map(option => {
              const selected =
                statusFilter === option.value;

              const disabled =
                option.value === 'upcoming' &&
                !hasSessionDates;

              return (
                <button
                  key={option.value}
                  type="button"
                  className={
                    selected
                      ? 'button-primary'
                      : 'button-quiet'
                  }
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() =>
                    setStatusFilter(option.value)
                  }
                >
                  {option.label} ({option.count})
                </button>
              );
            })}
          </div>

          {/* DATE DATA INFORMATION */}
          {!hasSessionDates && (
            <p
              className="muted"
              style={{
                fontSize: '0.85rem',
                marginBottom: '1rem'
              }}
            >
              Upcoming filtering and date sorting
              will be available when the backend
              provides session dates.
            </p>
          )}

          {/* RESULT COUNT AND RESET */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.75rem'
            }}
          >
            <p
              className="muted"
              aria-live="polite"
            >
              Showing {ordered.length} of{' '}
              {appointments.length} appointments
            </p>

            {filtersActive && (
              <button
                type="button"
                className="button-link"
                onClick={clearFilters}
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
      )}

      {/* NO APPOINTMENTS */}
      {!loading &&
        !error &&
        appointments.length === 0 && (
          <div className="panel empty">
            <h2>No sessions yet</h2>

            <p className="muted">
              Book a slot under Find a tutor
              and it will show up here.
            </p>
          </div>
        )}

      {/* NO MATCHING RESULTS */}
      {!loading &&
        appointments.length > 0 &&
        ordered.length === 0 && (
          <div className="panel empty">
            <h2>No matching appointments</h2>

            <p className="muted">
              No appointments match the current
              search or status filter.
            </p>

            <button
              type="button"
              className="button-quiet"
              onClick={clearFilters}
            >
              Show all appointments
            </button>
          </div>
        )}

      {/* APPOINTMENT LIST */}
      {!loading && ordered.length > 0 && (
        <ul className="appointment-list">
          {ordered.map(appointment => {
            const status = getStatus(
              appointment
            );

            const isConfirmed =
              status === 'confirmed';

            const isCancelled =
              status === 'cancelled';

            const sessionTimestamp =
              getSessionTimestamp(appointment);

            const isUpcoming =
              isConfirmed &&
              sessionTimestamp !== null &&
              now !== null &&
              sessionTimestamp > now;

            return (
              <li
                key={appointment.appointmentId}
                className={
                  isCancelled
                    ? 'appointment-item is-cancelled'
                    : 'appointment-item'
                }
              >
                <div className="appointment-main">
                  {/* SESSION TOPIC */}
                  <h2>{appointment.topic}</h2>

                  {/* TUTOR NAME */}
                  {appointment.tutorDisplayName && (
                    <p className="appointment-notes">
                      <strong>Tutor:</strong>{' '}
                      {appointment.tutorDisplayName}
                    </p>
                  )}

                  {/* SESSION DATE AND TIME */}
                  {sessionTimestamp !== null &&
                    appointment.startTime && (
                      <p className="appointment-notes">
                        <strong>When:</strong>{' '}
                        {formatDay(
                          appointment.startTime
                        )}
                        {' at '}
                        {formatTime(
                          appointment.startTime
                        )}

                        {appointment.endTime && (
                          <>
                            {' to '}
                            {formatTime(
                              appointment.endTime
                            )}
                          </>
                        )}
                      </p>
                    )}

                  {/* SESSION NOTES */}
                  {appointment.notes && (
                    <p className="appointment-notes">
                      {appointment.notes}
                    </p>
                  )}

                  {/* BOOKING REFERENCE */}
                  <p
                    className="appointment-ref"
                    title={
                      `Appointment ${appointment.appointmentId}, ` +
                      `slot ${appointment.slotId}`
                    }
                  >
                    Reference{' '}
                    {appointment.appointmentId.slice(
                      0,
                      8
                    )}
                  </p>

                  {/* UPCOMING LABEL */}
                  {isUpcoming && (
                    <p
                      style={{
                        fontSize: '0.85rem',
                        fontWeight: 600,
                        marginTop: '0.5rem'
                      }}
                    >
                      Upcoming session
                    </p>
                  )}
                </div>

                {/* STATUS AND CANCELLATION */}
                <div className="appointment-side">
                  <span
                    className={
                      isConfirmed
                        ? 'status status-confirmed'
                        : isCancelled
                          ? 'status status-cancelled'
                          : 'status'
                    }
                  >
                    {isConfirmed
                      ? 'Confirmed'
                      : isCancelled
                        ? 'Cancelled'
                        : String(appointment.status)}
                  </span>

                  {/* CANCEL SESSION */}
                  {isConfirmed && (
                    <button
                      type="button"
                      className="button-danger"
                      disabled={
                        cancellingId !== null
                      }
                      onClick={() => {
                        void handleCancel(
                          appointment.appointmentId
                        );
                      }}
                    >
                      {cancellingId ===
                      appointment.appointmentId
                        ? 'Cancelling...'
                        : 'Cancel session'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
