
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createTutorService,
  type TutorRepository,
  type Tutor,
  type AvailabilitySlot
} from '../../src/team-api/services/tutors.service.js';

// Example test identifiers
const tutorId =
  '11111111-1111-4111-8111-111111111111';

const ownerId =
  '22222222-2222-4222-8222-222222222222';

const otherId =
  '33333333-3333-4333-8333-333333333333';

// Example tutor
const tutor: Tutor = {
  id: tutorId,
  userId: ownerId,
  displayName: 'Test Tutor',
  bio: 'Calculus'
};

// Future appointment time
function futureDates() {
  const start = new Date(
    Date.now() + 86400000
  );

  const end = new Date(
    start.getTime() + 3600000
  );

  return {
    startTime: start.toISOString(),
    endTime: end.toISOString()
  };
}

// Example availability slot
function exampleSlot(): AvailabilitySlot {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    tutorId,
    ...futureDates()
  };
}

// Mock Azmain's repository
function mockRepository(): TutorRepository {
  return {
    findAllTutors: async () => [tutor],

    findTutorById: async id =>
      id === tutorId ? tutor : null,

    findAvailableSlots: async () =>
      [exampleSlot()],

    createSlotIfNoOverlap: async (
      id,
      start,
      end
    ) => ({
      id: exampleSlot().id,
      tutorId: id,
      startTime: start.toISOString(),
      endTime: end.toISOString()
    }),

    findTutorByUserId: async userId =>
      userId === ownerId ? tutor : null,

    cancelSlot: async () => 'cancelled',

    rescheduleSlot: async (id, slot, start, end) => ({
      id: slot,
      tutorId: id,
      startTime: start.toISOString(),
      endTime: end.toISOString()
    }),

    findBookedSessions: async id =>
      id === tutorId
        ? [{
          appointmentId: '6f1c1f3e-8f7a-4c1e-9b1a-2a0d6c3e4f51',
          slotId: exampleSlot().id,
          ...futureDates(),
          status: 'confirmed' as const,
          topic: 'Limits',
          student: { email: 'student@orbit.test' }
        }]
        : []
  };
}

// TEST 1: Tutor listing

test('GET tutors returns tutor profiles', async () => {
  const service = createTutorService(
    mockRepository()
  );

  const result = await service.getAllTutors();

  assert.equal(result.length, 1);
  assert.equal(result[0].displayName, 'Test Tutor');
  assert.equal(result[0].bio, 'Calculus');
});

// TEST 2: Retrieve available slots

test('GET tutor slots returns available slots', async () => {
  const service = createTutorService(
    mockRepository()
  );

  const result = await service.getAvailableSlots(
    tutorId
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].tutorId, tutorId);
});

// TEST 3: Invalid tutor ID

test('Invalid tutor ID is rejected', async () => {
  const service = createTutorService(
    mockRepository()
  );

  await assert.rejects(
    () => service.getAvailableSlots('invalid-id'),
    { statusCode: 400, code: 'INVALID_TUTOR_ID' }
  );
});

// TEST 4: Unknown tutor

test('Unknown tutor returns 404', async () => {
  const service = createTutorService(
    mockRepository()
  );

  await assert.rejects(
    () => service.getAvailableSlots(otherId),
    { statusCode: 404, code: 'TUTOR_NOT_FOUND' }
  );
});

// TEST 5: Student cannot create availability

test('Students cannot create tutor slots', async () => {
  const service = createTutorService(
    mockRepository()
  );

  await assert.rejects(
    () => service.createAvailability(
      { userId: otherId, role: 'student' },
      tutorId,
      futureDates()
    ),
    { statusCode: 403, code: 'FORBIDDEN' }
  );
});

// TEST 6: Tutor ownership

test('Tutor cannot modify another tutor', async () => {
  const service = createTutorService(
    mockRepository()
  );

  await assert.rejects(
    () => service.createAvailability(
      { userId: otherId, role: 'tutor' },
      tutorId,
      futureDates()
    ),
    { statusCode: 403, code: 'FORBIDDEN' }
  );
});

// TEST 7: Past availability

test('Past availability is rejected', async () => {
  const service = createTutorService(
    mockRepository()
  );

  const start = new Date(
    Date.now() - 86400000
  ).toISOString();

  const end = new Date(
    Date.now() - 82800000
  ).toISOString();

  await assert.rejects(
    () => service.createAvailability(
      { userId: ownerId, role: 'tutor' },
      tutorId,
      { startTime: start, endTime: end }
    ),
    { statusCode: 400, code: 'INVALID_START_TIME' }
  );
});

// TEST 8: Invalid time interval

test('End time before start time is rejected', async () => {
  const service = createTutorService(
    mockRepository()
  );

  const dates = futureDates();

  await assert.rejects(
    () => service.createAvailability(
      { userId: ownerId, role: 'tutor' },
      tutorId,
      {
        startTime: dates.endTime,
        endTime: dates.startTime
      }
    ),
    { statusCode: 400, code: 'INVALID_TIME_INTERVAL' }
  );
});

// TEST 9: Overlapping availability

test('Overlapping slots return 409', async () => {
  const repo = mockRepository();

  repo.createSlotIfNoOverlap =
    async () => null;

  const service = createTutorService(repo);

  await assert.rejects(
    () => service.createAvailability(
      { userId: ownerId, role: 'tutor' },
      tutorId,
      futureDates()
    ),
    { statusCode: 409, code: 'SLOT_OVERLAP' }
  );
});

// TEST 10: Successful slot creation

test('Tutor can create valid availability', async () => {
  const service = createTutorService(
    mockRepository()
  );

  const result = await service.createAvailability(
    { userId: ownerId, role: 'tutor' },
    tutorId,
    futureDates()
  );

  assert.equal(result.tutorId, tutorId);
  assert.ok(result.id);
  assert.ok(
    new Date(result.endTime) >
    new Date(result.startTime)
  );
});

test('Tutor listing exposes profile fields without internal ownership', async () => {
  const service = createTutorService(mockRepository());
  assert.deepEqual(await service.getAllTutors(), [{ id: tutorId, displayName: 'Test Tutor', bio: 'Calculus' }]);
});

test('Availability rejects invalid calendar dates, missing timezones and unknown fields', async () => {
  const service = createTutorService(mockRepository());
  const user = { userId: ownerId, role: 'tutor' as const };
  for (const startTime of ['2030-02-30T12:00:00Z', '2030-01-01T24:00:00Z', '2030-01-01T10:00:00', 'January 1, 2030Z']) {
    await assert.rejects(() => service.createAvailability(user, tutorId, {
      startTime, endTime: '2030-03-01T13:00:00Z',
    }), { statusCode: 400, code: 'INVALID_DATE' });
  }
  await assert.rejects(() => service.createAvailability(user, tutorId, {
    ...futureDates(), userId: otherId,
  }), { statusCode: 400, code: 'INVALID_REQUEST' });
});

test('Availability forwards verified ownership to the atomic repository insert', async () => {
  const repo = mockRepository();
  const create = repo.createSlotIfNoOverlap;
  let owner: string | undefined;
  repo.createSlotIfNoOverlap = async (id, start, end, ownerUserId) => {
    owner = ownerUserId;
    return create(id, start, end, ownerUserId);
  };
  await createTutorService(repo).createAvailability({ userId: ownerId, role: 'tutor' }, tutorId, futureDates());
  assert.equal(owner, ownerId);
});

test('Booked sessions are only available to tutors', async () => {
  const service = createTutorService(mockRepository());
  await assert.rejects(
    () => service.getMyBookedSessions({ userId: otherId, role: 'student' }),
    { statusCode: 403, code: 'FORBIDDEN' }
  );
});

test('Booked sessions come from the profile the signed-in tutor owns', async () => {
  const repo = mockRepository();
  let requestedProfile: string | undefined;
  const find = repo.findBookedSessions;
  repo.findBookedSessions = async id => {
    requestedProfile = id;
    return find(id);
  };
  const sessions = await createTutorService(repo).getMyBookedSessions({ userId: ownerId, role: 'tutor' });
  assert.equal(requestedProfile, tutorId);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].student.email, 'student@orbit.test');
});

test('A tutor account without a profile gets 404, not someone else\'s sessions', async () => {
  const service = createTutorService(mockRepository());
  await assert.rejects(
    () => service.getMyBookedSessions({ userId: otherId, role: 'tutor' }),
    { statusCode: 404, code: 'TUTOR_NOT_FOUND' }
  );
});

const someSlotId = '7a1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

test('Only the owning tutor can cancel or edit a slot', async () => {
  const repo = mockRepository();
  let touched = false;
  repo.cancelSlot = async () => { touched = true; return 'cancelled'; };
  repo.rescheduleSlot = async () => { touched = true; return 'booked'; };
  const service = createTutorService(repo);

  for (const user of [
    { userId: otherId, role: 'student' as const },
    { userId: otherId, role: 'tutor' as const },
  ]) {
    await assert.rejects(() => service.cancelSlot(user, tutorId, someSlotId), { statusCode: 403, code: 'FORBIDDEN' });
    await assert.rejects(() => service.updateSlot(user, tutorId, someSlotId, futureDates()), { statusCode: 403, code: 'FORBIDDEN' });
  }
  // The checks happen before the database is touched.
  assert.equal(touched, false);
});

test('Slot cancel and edit reject malformed identifiers and bodies', async () => {
  const service = createTutorService(mockRepository());
  const owner = { userId: ownerId, role: 'tutor' as const };
  await assert.rejects(() => service.cancelSlot(owner, tutorId, 'not-a-uuid'), { statusCode: 400, code: 'INVALID_SLOT_ID' });
  await assert.rejects(() => service.updateSlot(owner, tutorId, someSlotId, { ...futureDates(), extra: 1 }), { statusCode: 400, code: 'INVALID_REQUEST' });
  await assert.rejects(() => service.updateSlot(owner, tutorId, someSlotId, {
    startTime: '2020-01-01T10:00:00Z', endTime: '2020-01-01T11:00:00Z',
  }), { statusCode: 400, code: 'INVALID_START_TIME' });
});

test('Slot cancel and edit outcomes map to documented errors', async () => {
  const owner = { userId: ownerId, role: 'tutor' as const };
  const repo = mockRepository();
  const service = createTutorService(repo);

  repo.cancelSlot = async () => 'already_cancelled';
  await service.cancelSlot(owner, tutorId, someSlotId);
  repo.cancelSlot = async () => 'not_found';
  await assert.rejects(() => service.cancelSlot(owner, tutorId, someSlotId), { statusCode: 404, code: 'SLOT_NOT_FOUND' });
  repo.cancelSlot = async () => 'started';
  await assert.rejects(() => service.cancelSlot(owner, tutorId, someSlotId), { statusCode: 409, code: 'SLOT_STARTED' });

  for (const [result, status, code] of [
    ['not_found', 404, 'SLOT_NOT_FOUND'],
    ['started', 409, 'SLOT_STARTED'],
    ['booked', 409, 'SLOT_BOOKED'],
    ['overlap', 409, 'SLOT_OVERLAP'],
  ] as const) {
    repo.rescheduleSlot = async () => result;
    await assert.rejects(() => service.updateSlot(owner, tutorId, someSlotId, futureDates()), { statusCode: status, code });
  }
});
