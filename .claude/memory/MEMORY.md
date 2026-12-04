# Memory Index

Technical design notes, public. Organisation-specific notes live in a private repository cloned
beside this one (see `CLAUDE.md`); never copy their content here.

- [Overview](project_overview.md): what the tool is, the vocabulary (three moments, bénévoles / Staff / Responsables, régie, codes) and the six principles every change keeps.
- [Architecture](project_architecture.md): packages, engine in the browser, whole-plan saves and PLAN_FORMAT, schema.sql as mirror, row-level budget, realtime, functions and CORS secret.
- [Data rules](project_data_rules.md): decimal hours, keys, tiers, proposals, re-imports that keep corrections, display names, codes, meals, erasure, Loto mode.
- [Security model](project_security_model.md): RLS per event, roles, MFA in the base, code gate, secrets, CSP, checks to run after a change.
- [Limits and traps](project_limits.md): Supabase Site URL, SMTP 465, poolers, free plan, HelloAsso relay, one-format parsers, test and Windows traps.
- [Modules](feature_modules.md): where each functional module lives and the choices that matter when changing it.
- [Engine API](project_engine_api.md): the engine's public surface, issue codes, invariants, timings.
- [Conventions](feedback_conventions.md): French UI, no em dash, gender-neutral French, generic events, fictional test data.
- [Workflow](feedback_workflow.md): private notes outside the repo, commit guard, pull requests, tests, docs, migration and deploy order.
