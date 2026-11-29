CREATE TABLE lines (
  id         text PRIMARY KEY,            -- 'family', 'lab'
  name       text NOT NULL,
  event_seq  bigint NOT NULL DEFAULT 0    -- last event number issued for this line
);

CREATE TABLE doctors (
  id       text PRIMARY KEY,              -- 'dr-cohen'
  name     text NOT NULL,
  line_id  text NOT NULL REFERENCES lines(id)
);

CREATE TABLE line_counters (
  line_id       text NOT NULL REFERENCES lines(id),
  service_date  date NOT NULL,
  last_number   integer NOT NULL,
  PRIMARY KEY (line_id, service_date)
);

CREATE TABLE tickets (
  id            uuid PRIMARY KEY,
  line_id       text NOT NULL REFERENCES lines(id),
  service_date  date NOT NULL,
  number        integer NOT NULL,
  status        text NOT NULL
                CHECK (status IN ('waiting', 'called', 'completed', 'skipped')),
  doctor_id     text REFERENCES doctors(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  called_at     timestamptz,
  finished_at   timestamptz,
  UNIQUE (line_id, service_date, number),
  CHECK ((status = 'waiting') = (doctor_id IS NULL))
);

-- A doctor can have at most one patient in status 'called'.
CREATE UNIQUE INDEX one_active_ticket_per_doctor
  ON tickets (doctor_id) WHERE status = 'called';

CREATE INDEX tickets_waiting
  ON tickets (line_id, service_date, number) WHERE status = 'waiting';

CREATE TABLE outbox (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id      uuid NOT NULL UNIQUE,
  line_id       text NOT NULL,
  seq           bigint NOT NULL,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz,
  UNIQUE (line_id, seq)
);

CREATE INDEX outbox_unpublished ON outbox (id) WHERE published_at IS NULL;

-- Seed data: two lines and three doctors.
INSERT INTO lines (id, name) VALUES
  ('family', 'Family Doctor'),
  ('lab', 'Blood Tests');

INSERT INTO doctors (id, name, line_id) VALUES
  ('dr-cohen', 'Dr. Cohen', 'family'),
  ('dr-levi', 'Dr. Levi', 'family'),
  ('dr-amar', 'Dr. Amar', 'lab');