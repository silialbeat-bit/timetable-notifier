CREATE TABLE IF NOT EXISTS subscriber (
 chat TEXT PRIMARY KEY, seen TEXT NOT NULL DEFAULT '{}', due INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pending ON subscriber(due);
CREATE TABLE IF NOT EXISTS cards (
 day TEXT PRIMARY KEY, version TEXT NOT NULL, image BLOB NOT NULL, file_id TEXT, end_time TEXT
);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS teacher_cards (
 teacher TEXT NOT NULL, name TEXT NOT NULL, day TEXT NOT NULL, end_time TEXT NOT NULL,
 version TEXT NOT NULL, image BLOB NOT NULL, file_id TEXT, PRIMARY KEY(teacher, day)
);
CREATE INDEX IF NOT EXISTS teacher_days ON teacher_cards(day,end_time);
