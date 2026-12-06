CREATE TABLE ai_model_settings (
  feature TEXT PRIMARY KEY,
  model TEXT NOT NULL
);

CREATE TABLE ai_call_log (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  feature TEXT NOT NULL,
  requested_model TEXT,
  response_model TEXT,
  status TEXT NOT NULL,
  http_status INTEGER,
  duration_ms INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  total_tokens INTEGER,
  upstream_request_id TEXT
);
CREATE INDEX ai_call_log_feature_id ON ai_call_log(feature, id DESC);
