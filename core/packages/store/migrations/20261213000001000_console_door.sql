-- Up Migration
-- GH-115 part 2 (specs/GH-115/2-console-accept-door.md): the web console is a fourth door kind,
-- `console`. The run log's actor check gains it in both the `owner:` and the `person:` forms, so a
-- console accept (or its refusal) can be recorded naming its door. Forward only. No row is
-- rewritten; an unknown door is still refused.
ALTER TABLE run_log DROP CONSTRAINT run_log_actor_check;
ALTER TABLE run_log ADD CONSTRAINT run_log_actor_check CHECK (actor ~ ('^(service|owner:[1-9][0-9]{0,18}@(cli|slack|mcp|console)'
  || '|forge:[1-9][0-9]{0,18}'
  || '|person:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(@(cli|slack|mcp|console))?)$'));
