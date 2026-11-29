-- Seed data: two lines and three doctors.
INSERT INTO lines (id, name) VALUES
  ('family', 'Family Doctor'),
  ('lab', 'Blood Tests');

INSERT INTO doctors (id, name, line_id) VALUES
  ('dr-cohen', 'Dr. Cohen', 'family'),
  ('dr-levi', 'Dr. Levi', 'family'),
  ('dr-amar', 'Dr. Amar', 'lab');