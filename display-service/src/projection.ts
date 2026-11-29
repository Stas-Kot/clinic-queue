export interface DoctorState {
  id: string;
  name: string;
  serving: number | null;
}

export interface LineState {
  id: string;
  name: string;
  serviceDate: string;
  lastSeq: number; // last event number applied to this line
  waiting: number[];
  doctors: DoctorState[];
}

export interface ClinicEvent {
  eventId: string;
  lineId: string;
  seq: number;
  type: string;
  occurredAt: string;
  data: {
    ticketId: string;
    lineId: string;
    serviceDate: string;
    number: number;
    doctorId?: string;
  };
}

export type Decision = 'ignore' | 'apply' | 'resync';

// The three consumer rules, plus two safe fallbacks (unknown line, new day).
export function decide(state: LineState | null, event: ClinicEvent): Decision {
  if (!state) return 'resync'; // nothing known about this line yet
  if (event.seq <= state.lastSeq) return 'ignore'; // already applied: duplicate or old
  if (event.data.serviceDate !== state.serviceDate) return 'resync'; // a new day started
  if (event.seq === state.lastSeq + 1) return 'apply'; // the next one, in order
  return 'resync'; // a gap: an event is missing
}

// Returns the new state; never mutates the old one.
export function applyEvent(state: LineState, event: ClinicEvent): LineState {
  const { type, data } = event;
  let waiting = state.waiting;
  let doctors = state.doctors;

  switch (type) {
    case 'ticket.issued':
      if (!waiting.includes(data.number)) {
        waiting = [...waiting, data.number].sort((a, b) => a - b);
      }
      break;
    case 'ticket.called':
      waiting = waiting.filter(n => n !== data.number);
      doctors = doctors.map(d => (d.id === data.doctorId ? { ...d, serving: data.number } : d));
      break;
    case 'ticket.completed':
    case 'ticket.skipped':
      doctors = doctors.map(d => (d.id === data.doctorId ? { ...d, serving: null } : d));
      break;
    default:
      // Unknown event types change nothing, but the sequence number still advances.
      break;
  }

  return { ...state, waiting, doctors, lastSeq: event.seq };
}
