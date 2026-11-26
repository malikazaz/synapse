CREATE TABLE external_batches (
  user_id TEXT NOT NULL, source TEXT NOT NULL CHECK(source='passmedicine'), request_id TEXT NOT NULL,
  revision INTEGER NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL,
  PRIMARY KEY(user_id,source,request_id), UNIQUE(user_id,source,revision)
);
CREATE TABLE external_questions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, source TEXT NOT NULL CHECK(source='passmedicine'),
  source_bank TEXT NOT NULL CHECK(source_bank='ukmla'), external_question_id TEXT NOT NULL,
  category TEXT NOT NULL, subcategory TEXT, topic_title TEXT NOT NULL, stem TEXT, options TEXT,
  correct_answer TEXT, explanation_heading TEXT, explanation_snippet TEXT, "references" TEXT,
  peer_pct_correct REAL CHECK(peer_pct_correct BETWEEN 0 AND 100), first_seen_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(source,external_question_id), UNIQUE(id,user_id)
);
CREATE TABLE external_attempts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, external_question_fk TEXT NOT NULL,
  answered_on TEXT NOT NULL, attempt_number INTEGER CHECK(attempt_number>0), day_ordinal INTEGER CHECK(day_ordinal>0),
  is_first_attempt INTEGER CHECK(is_first_attempt IN (0,1)), chosen_answer TEXT, result TEXT NOT NULL CHECK(result IN ('correct','incorrect','partial')),
  score_num INTEGER, score_den INTEGER, flagged INTEGER NOT NULL CHECK(flagged IN (0,1)), import_batch_id TEXT NOT NULL, imported_at TEXT NOT NULL,
  CHECK(attempt_number IS NOT NULL OR day_ordinal IS NOT NULL),
  CHECK((result<>'partial' AND score_num IS NULL AND score_den IS NULL) OR (score_num IS NOT NULL AND score_den IS NOT NULL AND score_den>0 AND score_num BETWEEN 0 AND score_den)),
  FOREIGN KEY(external_question_fk,user_id) REFERENCES external_questions(id,user_id),
  UNIQUE(user_id,external_question_fk,attempt_number)
);
CREATE UNIQUE INDEX external_day_ordinal ON external_attempts(user_id,external_question_fk,answered_on,day_ordinal) WHERE day_ordinal IS NOT NULL;
CREATE UNIQUE INDEX external_first ON external_attempts(user_id,external_question_fk) WHERE is_first_attempt=1;
CREATE INDEX external_by_day ON external_attempts(user_id,answered_on);
CREATE TABLE external_question_mappings (
  external_question_fk TEXT NOT NULL REFERENCES external_questions(id), role TEXT NOT NULL CHECK(role IN ('primary','secondary')),
  ukmla_condition TEXT REFERENCES topics(id), ukmla_presentation TEXT REFERENCES topics(id), synapse_topic_id TEXT NOT NULL REFERENCES topics(id),
  domain TEXT NOT NULL CHECK(domain IN ('recognition','foundations','investigations','management','safety')),
  confidence REAL NOT NULL CHECK(confidence BETWEEN 0 AND 1), status TEXT NOT NULL CHECK(status IN ('proposed','confirmed','rejected')),
  proposed_by TEXT NOT NULL CHECK(proposed_by IN ('auto','assistant','user')), revision TEXT NOT NULL,
  PRIMARY KEY(external_question_fk,role,synapse_topic_id)
);
CREATE UNIQUE INDEX external_primary ON external_question_mappings(external_question_fk) WHERE role='primary';
CREATE TABLE external_stats_snapshots (
  user_id TEXT NOT NULL, source TEXT NOT NULL CHECK(source='passmedicine'), captured_at TEXT NOT NULL,
  overall_answered INTEGER NOT NULL CHECK(overall_answered>=0), overall_pct REAL NOT NULL CHECK(overall_pct BETWEEN 0 AND 100),
  peer_avg_pct REAL CHECK(peer_avg_pct BETWEEN 0 AND 100), percentile REAL CHECK(percentile BETWEEN 0 AND 100),
  per_category TEXT NOT NULL CHECK(json_valid(per_category)), per_subcategory TEXT NOT NULL CHECK(json_valid(per_subcategory)),
  PRIMARY KEY(user_id,source,captured_at)
);
