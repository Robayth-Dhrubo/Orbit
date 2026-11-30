
/**
 * ORBIT Frontend API Client
 * Connects React to the real Express backend.
 */

// USER AND AUTHENTICATION TYPES

export type Role = 'student' | 'tutor';

export interface User {
  id: string;
  email: string;
  role: Role;
  tutorProfileId?: string;
}

export interface AuthSession {
  user: User;
  token: string;
  tokenType: string;
  expiresIn: number;
}

// TUTOR TYPES

export interface Tutor {
  id: string;
  displayName: string;
  bio: string;
}

// AVAILABILITY SLOT TYPES

export interface Slot {
  id: string;
  tutorId: string;
  startTime: string;
  endTime: string;
}

// APPOINTMENT TYPES

export interface Appointment {
  appointmentId: string;
  slotId: string;
  topic: string;
  notes?: string;
  status: string;

  // Phase 3 fields
  startTime?: string;
  endTime?: string;
  tutorDisplayName?: string;
  studentEmail?: string;
}

// BOOKING RECEIPT

export interface BookingReceipt {
  appointmentId: string;
  slotId: string;
  status: string;
}

// API ERROR HANDLING

export class ApiError extends Error {
  public status: number;
  public code: string;

  constructor(
    status: number,
    code: string,
    message: string
  ) {
    super(message);

    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// GENERAL API REQUEST FUNCTION

async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    idempotencyKey?: string;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  let response: Response;

  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body:
        options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Cannot connect to the ORBIT backend.'
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();

  let data: unknown;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      'The server returned an invalid response.'
    );
  }

  if (!response.ok) {
    let code = 'API_ERROR';
    let message = `Request failed (${response.status})`;

    if (
      data !== null &&
      typeof data === 'object' &&
      'error' in data
    ) {
      const error = data.error;

      if (
        error !== null &&
        typeof error === 'object'
      ) {
        if (
          'code' in error &&
          typeof error.code === 'string'
        ) {
          code = error.code;
        }

        if (
          'message' in error &&
          typeof error.message === 'string'
        ) {
          message = error.message;
        }
      }
    }

    throw new ApiError(response.status, code, message);
  }

  return data as T;
}

// ==========================================
// AUTHENTICATION
// ==========================================

export function login(
  email: string,
  password: string
) {
  return request<AuthSession>('/auth/login', {
    method: 'POST',
    body: {
      email,
      password
    }
  });
}

export function registerStudent(
  email: string,
  password: string
) {
  return request<AuthSession>('/auth/register', {
    method: 'POST',
    body: {
      email,
      password,
      role: 'student'
    }
  });
}

export function registerTutor(
  email: string,
  password: string,
  displayName: string
) {
  return request<AuthSession>('/auth/register', {
    method: 'POST',
    body: {
      email,
      password,
      role: 'tutor',
      displayName
    }
  });
}

// ==========================================
// EXISTING TUTOR ENDPOINTS
// ==========================================

export function getTutors() {
  return request<Tutor[]>('/tutors');
}

export function getTutorSlots(
  tutorId: string
) {
  return request<Slot[]>(
    `/tutors/${encodeURIComponent(tutorId)}/slots`
  );
}

export function createTutorSlot(
  tutorId: string,
  startTime: string,
  endTime: string,
  token: string
) {
  return request<Slot>(
    `/tutors/${encodeURIComponent(tutorId)}/slots`,
    {
      method: 'POST',
      token,
      body: {
        startTime,
        endTime
      }
    }
  );
}

// ==========================================
// EXISTING APPOINTMENT ENDPOINTS
// ==========================================

export function bookAppointment(
  slotId: string,
  topic: string,
  notes: string,
  token: string,
  idempotencyKey: string
) {
  return request<BookingReceipt>(
    '/appointments',
    {
      method: 'POST',
      token,
      idempotencyKey,
      body: {
        slotId,
        topic,
        notes
      }
    }
  );
}

export function getMyAppointments(
  token: string
) {
  return request<Appointment[]>(
    '/appointments',
    {
      token
    }
  );
}

export function cancelAppointment(
  appointmentId: string,
  token: string
) {
  return request<void>(
    `/appointments/${encodeURIComponent(appointmentId)}`,
    {
      method: 'DELETE',
      token
    }
  );
}

// ==========================================
// PHASE 3 — NEW TUTOR MANAGEMENT ENDPOINTS
// ==========================================

// 1. List appointments booked with the tutor

export function listMyTutorAppointments(
  token: string
) {
  return request<Appointment[]>(
    '/tutors/me/appointments',
    {
      token
    }
  );
}

// 2. Cancel a tutor availability slot

export function cancelSlot(
  token: string,
  tutorId: string,
  slotId: string
) {
  return request<void>(
    `/tutors/${encodeURIComponent(tutorId)}/slots/${encodeURIComponent(slotId)}`,
    {
      method: 'DELETE',
      token
    }
  );
}

// 3. Edit an existing tutor availability slot

export function updateSlot(
  token: string,
  tutorId: string,
  slotId: string,
  updates: {
    startTime: string;
    endTime: string;
  }
) {
  return request<Slot>(
    `/tutors/${encodeURIComponent(tutorId)}/slots/${encodeURIComponent(slotId)}`,
    {
      method: 'PATCH',
      token,
      body: updates
    }
  );
}
