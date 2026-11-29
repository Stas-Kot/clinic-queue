import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, decide, type ClinicEvent, type LineState } from './projection.js';

const state: LineState = {
  id: 'family',
  name: 'Family Doctor',
  serviceDate: '2026-11-29',
  lastSeq: 10,
  waiting: [5, 6],
  doctors: [{ id: 'dr-cohen', name: 'Dr. Cohen', serving: 4 }],
};

function event(seq: number, type: string, data: Partial<ClinicEvent['data']> = {}): ClinicEvent {
  return {
    eventId: `e${seq}`,
    lineId: 'family',
    seq,
    type,
    occurredAt: '2026-11-29T10:00:00Z',
    data: {
      ticketId: 't',
      lineId: 'family',
      serviceDate: '2026-11-29',
      number: 7,
      ...data,
    },
  };
}

test('a duplicate or older event is ignored', () => {
  assert.equal(decide(state, event(10, 'ticket.issued')), 'ignore');
  assert.equal(decide(state, event(9, 'ticket.issued')), 'ignore');
});

test('the next event in order is applied', () => {
  assert.equal(decide(state, event(11, 'ticket.issued')), 'apply');
});

test('a gap in the sequence triggers a resync', () => {
  assert.equal(decide(state, event(12, 'ticket.issued')), 'resync');
});

test('an unknown line triggers a resync', () => {
  assert.equal(decide(null, event(1, 'ticket.issued')), 'resync');
});

test('calling a ticket moves it from waiting to the doctor', () => {
  const next = applyEvent(state, event(11, 'ticket.called', { number: 5, doctorId: 'dr-cohen' }));
  assert.deepEqual(next.waiting, [6]);
  assert.equal(next.doctors[0]!.serving, 5);
  assert.equal(next.lastSeq, 11);
});

test('finishing a ticket frees the doctor', () => {
  const next = applyEvent(state, event(11, 'ticket.completed', { doctorId: 'dr-cohen' }));
  assert.equal(next.doctors[0]!.serving, null);
});

test('applying never mutates the previous state', () => {
  applyEvent(state, event(11, 'ticket.issued'));
  assert.deepEqual(state.waiting, [5, 6]);
  assert.equal(state.lastSeq, 10);
});
