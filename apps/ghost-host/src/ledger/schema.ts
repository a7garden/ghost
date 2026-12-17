
/** The selectable tools when migration 3 was written. Migrations are immutable; later tools are opt-in. */
export const MIGRATION_3_TOOLS: readonly string[] = [
  "work_create", "work_list", "work_inspect", "work_update", "work_cancel", "schedule_create", "schedule_list", "schedule_cancel",
  "ghost_list", "read", "write", "edit", "bash", "publish_artifact", "delegate", "memory_search", "memory_recall", "memory_retain",
  "document_spaces", "document_list", "document_read", "document_propose",
];

/**
 * Ledger migrations, applied in order inside one transaction each.
 * `PRAGMA user_version` records how many have run. Append only.
 */
export const MIGRATIONS: readonly string[] = [
  /* 1 */ `
  CREATE TABLE ghosts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    persona TEXT NOT NULL,
    look TEXT NOT NULL,
    model TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL CHECK (state IN ('active','paused','retired')),
    direct_conversation_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX ghosts_one_default ON ghosts(is_default) WHERE is_default = 1;

  CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    ghost_id TEXT NOT NULL REFERENCES ghosts(id),
    kind TEXT NOT NULL CHECK (kind IN ('direct','work','review')),
    work_id TEXT,
    title TEXT NOT NULL,
    privacy TEXT NOT NULL CHECK (privacy IN ('public','private','local')),
    model TEXT,
    busy INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    pi_conversation_id TEXT UNIQUE
  );
  CREATE INDEX conversations_by_ghost ON conversations(ghost_id, kind);
  CREATE UNIQUE INDEX conversations_one_work ON conversations(work_id, kind) WHERE work_id IS NOT NULL;

  CREATE TABLE works (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES works(id),
    root_id TEXT NOT NULL,
    ghost_id TEXT NOT NULL REFERENCES ghosts(id),
    origin_conversation_id TEXT NOT NULL REFERENCES conversations(id),
    conversation_id TEXT REFERENCES conversations(id),
    title TEXT NOT NULL,
    brief TEXT NOT NULL,
    acceptance TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued','running','waiting','verifying','blocked','done','failed','cancelled')),
    revision INTEGER NOT NULL,
    revisions_used INTEGER NOT NULL DEFAULT 0,
    idle_nudges INTEGER NOT NULL DEFAULT 0,
    reported_at INTEGER,
    deadline_at INTEGER,
    result TEXT,
    verdict TEXT,
    reason TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX works_by_parent ON works(parent_id);
  CREATE INDEX works_by_state ON works(state, updated_at);
  CREATE INDEX works_by_ghost ON works(ghost_id, updated_at);

  CREATE TABLE decisions (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    ghost_id TEXT NOT NULL REFERENCES ghosts(id),
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    work_id TEXT REFERENCES works(id),
    effect_id TEXT,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    options TEXT NOT NULL,
    proposal TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending','approved','denied','answered','cancelled')),
    answer TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    followed_up_at INTEGER
  );
  CREATE INDEX decisions_by_state ON decisions(state, created_at);
  CREATE INDEX decisions_by_work ON decisions(work_id);

  CREATE TABLE effects (
    id TEXT PRIMARY KEY,
    work_id TEXT REFERENCES works(id),
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    call_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    summary TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending','done','unknown','denied')),
    result TEXT,
    created_at INTEGER NOT NULL,
    ended_at INTEGER,
    UNIQUE (conversation_id, call_id)
  );
  CREATE INDEX effects_by_work ON effects(work_id);
  CREATE INDEX effects_by_state ON effects(state);

  CREATE TABLE artifacts (
    digest TEXT NOT NULL,
    work_id TEXT REFERENCES works(id),
    name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (digest, work_id, name)
  );
  CREATE INDEX artifacts_by_work ON artifacts(work_id);

  CREATE TABLE schedules (
    id TEXT PRIMARY KEY,
    ghost_id TEXT NOT NULL REFERENCES ghosts(id),
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    prompt TEXT NOT NULL,
    spec TEXT NOT NULL,
    next_at INTEGER,
    state TEXT NOT NULL CHECK (state IN ('active','paused','done')),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX schedules_due ON schedules(state, next_at);

  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    ghost_id TEXT,
    conversation_id TEXT,
    work_id TEXT,
    decision_id TEXT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    pushed_at INTEGER
  );
  CREATE INDEX notifications_recent ON notifications(created_at);
  CREATE INDEX notifications_unpushed ON notifications(pushed_at) WHERE pushed_at IS NULL;

  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    grants TEXT NOT NULL, -- Unused since 2026-11-08; kept so the previous release stays readable.
    push_token TEXT,
    push_environment TEXT,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    revoked_at INTEGER
  );

  CREATE TABLE pairings (
    code_hash TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    grants TEXT NOT NULL, -- Unused since 2026-11-08; kept so the previous release stays readable.
    expires_at INTEGER NOT NULL,
    device_id TEXT
  );

  CREATE TABLE spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    grants TEXT NOT NULL, -- Unused since 2026-11-09; kept so the previous release stays readable.
    created_at INTEGER NOT NULL
  );

  CREATE TABLE avatars (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    image_digest TEXT NOT NULL,
    design TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE providers (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    base_url TEXT,
    models TEXT NOT NULL,
    local INTEGER NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE requests (
    id TEXT PRIMARY KEY,
    principal TEXT NOT NULL,
    digest TEXT NOT NULL,
    outcome TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX events_at ON events(at);
  `,
  /* 2: no privacy tiers or local providers; every configured provider runs everything */ `
  ALTER TABLE conversations DROP COLUMN privacy;
  ALTER TABLE providers DROP COLUMN local;
  `,
  /* 3: explicit per-Ghost tool allow-lists; established Ghosts keep the full set they effectively had (frozen: the tool list as of migration 3) */ `
  ALTER TABLE ghosts ADD COLUMN tools TEXT NOT NULL DEFAULT '${JSON.stringify(MIGRATION_3_TOOLS)}';
  `,
  /* 4: per-Ghost model fallbacks and skills; deleted Ghosts stay as tombstones for their past Works */ `
  ALTER TABLE ghosts ADD COLUMN fallbacks TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE ghosts ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE ghosts ADD COLUMN deleted_at INTEGER;
  `,
  /* 5: reserve API identities before asynchronous effects; old receipts are complete */ `
  ALTER TABLE requests ADD COLUMN state TEXT NOT NULL DEFAULT 'done' CHECK (state IN ('pending', 'done'));
  `,
  /* 6: parent-first questions and bounded internal revision lessons */ `
  ALTER TABLE works ADD COLUMN revise_history TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE works ADD COLUMN question_nudges INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE work_questions (
    id TEXT PRIMARY KEY,
    work_id TEXT NOT NULL REFERENCES works(id),
    parent_work_id TEXT NOT NULL REFERENCES works(id),
    question TEXT NOT NULL,
    answer TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending','answered','cancelled')),
    created_at INTEGER NOT NULL,
    answered_at INTEGER,
    submitted_at INTEGER,
    answer_submitted_at INTEGER,
    nudge_count INTEGER NOT NULL DEFAULT 0,
    cancellation_reason TEXT,
    cancellation_submitted_at INTEGER
  );
  CREATE INDEX work_questions_by_work ON work_questions(work_id, state);
  CREATE INDEX work_questions_by_parent ON work_questions(parent_work_id, state);
  `,
  /* 7: explicit execution grants and durable, owner-approved activities */ `
  ALTER TABLE ghosts ADD COLUMN host_execution INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE works ADD COLUMN execution TEXT;
  ALTER TABLE works ADD COLUMN activity_id TEXT;
  ALTER TABLE works ADD COLUMN activity_run_id TEXT;
  ALTER TABLE works ADD COLUMN tool_scope TEXT;
  CREATE TABLE connections (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );
  CREATE TABLE activities (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );
  CREATE TABLE activity_runs (
    id TEXT PRIMARY KEY,
    activity_id TEXT NOT NULL REFERENCES activities(id),
    source_key TEXT NOT NULL,
    work_id TEXT REFERENCES works(id),
    data TEXT NOT NULL,
    UNIQUE(activity_id, source_key)
  );
  CREATE INDEX activity_runs_by_activity ON activity_runs(activity_id);
  `,
  /* 8: memory is an intrinsic Host facility, not an optional Ghost permission. Historical effect rows stay intact. */ `
  UPDATE ghosts SET tools = (
    SELECT COALESCE(json_group_array(value), '[]') FROM json_each(ghosts.tools)
    WHERE value NOT IN ('memory_search', 'memory_recall', 'memory_retain')
  );
  UPDATE works SET tool_scope = (
    SELECT COALESCE(json_group_array(value), '[]') FROM json_each(works.tool_scope)
    WHERE value NOT IN ('memory_search', 'memory_recall', 'memory_retain')
  ) WHERE tool_scope IS NOT NULL;
  UPDATE activities SET data = json_set(data, '$.tools', json((
    SELECT COALESCE(json_group_array(value), '[]') FROM json_each(activities.data, '$.tools')
    WHERE value NOT IN ('memory_search', 'memory_recall', 'memory_retain')
  )));
  `,
  /* 9: questions go to any live same-root peer Work, not only the delegator */ `
  ALTER TABLE work_questions RENAME COLUMN parent_work_id TO recipient_work_id;
  DROP INDEX work_questions_by_parent;
  CREATE INDEX work_questions_by_recipient ON work_questions(recipient_work_id, state);
  `,
  /*
   * 10: execution budget apart from the owner's due date. A live Ghost-set deadline becomes the same window
   * of working time, counted from now; the deadline itself is cleared. The UI's date-time picker is the
   * owner's only path and always lands on a whole minute, while a Ghost's "minutes from now" practically
   * never does, so a whole-minute deadline stays as the owner's due date. Activity runs keep their
   * owner-approved timeout as the due date and get a budget no shorter than it. Terminal rows keep the defaults.
   */ `
  ALTER TABLE works ADD COLUMN budget_minutes INTEGER NOT NULL DEFAULT 90;
  ALTER TABLE works ADD COLUMN budget_used_ms INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE works ADD COLUMN budget_since INTEGER;
  ALTER TABLE works ADD COLUMN budget_extended INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE works ADD COLUMN hold TEXT CHECK (hold IN ('quota','budget','repeat'));
  UPDATE works SET budget_minutes = MAX(1, MIN(10080, CAST(ROUND((deadline_at - created_at) / 60000.0) AS INTEGER)))
    WHERE state IN ('queued','running','waiting','verifying','blocked') AND deadline_at IS NOT NULL AND activity_id IS NOT NULL;
  UPDATE works SET budget_minutes = MAX(1, MIN(10080, CAST(ROUND((deadline_at - created_at) / 60000.0) AS INTEGER))), deadline_at = NULL
    WHERE state IN ('queued','running','waiting','verifying','blocked') AND deadline_at IS NOT NULL AND activity_id IS NULL AND deadline_at % 60000 <> 0;
  UPDATE works SET budget_since = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE state = 'running';
  `,
  /* 11: scope configuration and fresh-context conversation kinds. The runner disables FKs only for this rebuild. */ `
  CREATE TABLE scopes (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  INSERT INTO scopes SELECT id, json_object('id', id, 'name', name, 'ghostId', NULL, 'paths', json_array(path), 'vaultPath', path, 'state', 'active', 'attachments', json('[]'), 'limits', json('{}'), 'createdAt', created_at, 'updatedAt', created_at) FROM spaces;
  DROP TABLE spaces;
  ALTER TABLE works ADD COLUMN scope_id TEXT;
  ALTER TABLE works ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE works ADD COLUMN slot TEXT;
  ALTER TABLE works ADD COLUMN retry TEXT;
  ALTER TABLE works ADD COLUMN scope_references TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE ghosts ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE policy_rules (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE mcp_servers (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE config_revisions (id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT, data TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX config_revisions_by_entity ON config_revisions(entity, entity_id, at);
  CREATE TABLE conversations_new (
    id TEXT PRIMARY KEY,
    ghost_id TEXT NOT NULL REFERENCES ghosts(id),
    kind TEXT NOT NULL CHECK (kind IN ('direct','work','review','wake','subagent')),
    work_id TEXT,
    title TEXT NOT NULL,
    model TEXT,
    busy INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    pi_conversation_id TEXT UNIQUE
  );
  INSERT INTO conversations_new SELECT id, ghost_id, kind, work_id, title, model, busy, created_at, last_activity_at, pi_conversation_id FROM conversations;
  DROP TABLE conversations;
  ALTER TABLE conversations_new RENAME TO conversations;
  CREATE INDEX conversations_by_ghost ON conversations(ghost_id, kind);
  CREATE UNIQUE INDEX conversations_one_work ON conversations(work_id, kind) WHERE work_id IS NOT NULL AND kind IN ('work','review');
  UPDATE activities SET data = json_set(data, '$.scopeId', NULL);
  UPDATE activities SET data = json_set(data, '$.tools', json(
    (SELECT json_group_array(CASE value WHEN 'document_spaces' THEN 'document_scopes' ELSE value END) FROM json_each(activities.data, '$.tools'))
  ));
  UPDATE ghosts SET tools = replace(tools, '"document_spaces"', '"document_scopes"');
  UPDATE works SET tool_scope = replace(tool_scope, '"document_spaces"', '"document_scopes"') WHERE tool_scope IS NOT NULL;
  `,
  /* 12: managed coding turns with durable result or stop intent; retain legacy terminal bindings. */ `
  CREATE TABLE coding_runs (
    id TEXT PRIMARY KEY,
    work_id TEXT NOT NULL REFERENCES works(id),
    session TEXT NOT NULL,
    pane TEXT,
    terminal_id TEXT,
    reserved INTEGER NOT NULL CHECK (reserved IN (0, 1)),
    pending INTEGER NOT NULL CHECK (pending IN (0, 1)),
    started_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX coding_runs_by_work ON coding_runs(work_id, started_at, id);
  CREATE INDEX coding_runs_to_reconcile ON coding_runs(session) WHERE pending = 1 OR reserved = 1;
  CREATE INDEX coding_runs_by_pane ON coding_runs(session, pane, terminal_id);
  CREATE UNIQUE INDEX coding_runs_reserve_pane ON coding_runs(session, pane) WHERE reserved = 1 AND pane IS NOT NULL;
  CREATE UNIQUE INDEX coding_runs_reserve_terminal ON coding_runs(session, terminal_id) WHERE reserved = 1 AND terminal_id IS NOT NULL;
  `,
  /* 13: embedded Pi sessions, turn reservations and durable Ghost settlement evidence. */ `
  CREATE TABLE coding_sessions (
    id TEXT PRIMARY KEY,
    updated_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  `,
  /* 14: the package an installed Ghost came from; hand-made and main Ghosts stay NULL */ `
  ALTER TABLE ghosts ADD COLUMN source TEXT;
  `,
  /* 15: independent project conversations; retiring a Scope does not erase its threads. */ `
  ALTER TABLE conversations ADD COLUMN scope_id TEXT;
  /* Preserve old guarded PC path rights as policy, not as project routing. */
  INSERT INTO settings (key,value)
    SELECT 'policy:scope-path-ghost:' || id, json_quote(json_extract(data, '$.ghostId'))
    FROM scopes WHERE json_type(data, '$.ghostId') = 'text';
  UPDATE scopes SET data=json_remove(data, '$.ghostId') WHERE json_type(data, '$.ghostId') IS NOT NULL;
  UPDATE events SET data=json_remove(data, '$.scope.ghostId') WHERE json_extract(data, '$.type')='scope';
  `,
  /* 16: retain one execution conversation per Work, and a fresh review conversation per evidence attempt. */ `
  DROP INDEX conversations_one_work;
  CREATE UNIQUE INDEX conversations_one_work ON conversations(work_id, kind) WHERE work_id IS NOT NULL AND kind = 'work';
  CREATE INDEX conversations_review_work ON conversations(work_id) WHERE work_id IS NOT NULL AND kind = 'review';
  `,
  /* 17: seek the last retained change for a Work without parsing unrelated events. */ `
  CREATE INDEX events_work_seq ON events(json_extract(data, '$.work.id'), seq DESC)
    WHERE json_extract(data, '$.type') = 'work';
  `,
];
