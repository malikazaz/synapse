ALTER TABLE external_questions ADD COLUMN source_tags TEXT CHECK(source_tags IS NULL OR json_valid(source_tags));
ALTER TABLE external_question_mappings ADD COLUMN source TEXT NOT NULL DEFAULT 'assistant' CHECK(source IN ('assistant','passmed_tag','user'));
ALTER TABLE external_question_mappings ADD COLUMN rationale TEXT CHECK(length(rationale)<=500);
ALTER TABLE external_question_mappings ADD COLUMN confirmed_at TEXT;
ALTER TABLE external_question_mappings ADD COLUMN legacy_review INTEGER NOT NULL DEFAULT 0 CHECK(legacy_review IN (0,1));
UPDATE external_question_mappings SET source='user',legacy_review=1 WHERE proposed_by='user';
CREATE TABLE mapping_history (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, external_question_fk TEXT NOT NULL, role TEXT NOT NULL,
  old_topic TEXT NOT NULL, old_domain TEXT NOT NULL, old_source TEXT NOT NULL, confirmed_at TEXT,
  replaced_at TEXT NOT NULL, reason TEXT NOT NULL, replacement_topic TEXT, replacement_domain TEXT, replacement_source TEXT,
  FOREIGN KEY(external_question_fk,user_id) REFERENCES external_questions(id,user_id)
);
CREATE INDEX mapping_history_owner ON mapping_history(user_id,external_question_fk);
CREATE TABLE external_tag_settings(user_id TEXT PRIMARY KEY,trust_passmedicine_tags INTEGER NOT NULL CHECK(trust_passmedicine_tags IN (0,1)));
