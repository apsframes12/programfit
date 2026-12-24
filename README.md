# ProgramFit

School fit engine for Legacy Sports Advisors. It signs in with the same Legacy ARM account and keeps its data in the Legacy ARM Supabase project.

- **Sign-in:** the Legacy ARM login. Team members (admin, agent, intern) get in; pending and partner accounts don't.
- **Data:** every ProgramFit collection lives in `pf_docs` with team-only row-level security. Program profiles come from `programs.json` (public CollegeFootballData.com roster data), with any edits saved on top in Supabase.
- **Legacy ARM link:** open `#legacy=<athlete id>` to run ProgramFit for a Legacy ARM player. "Sync to Legacy ARM" sends the latest run's school fits to that player's page (`pf_sync_report`). Linked players sync by themselves after each new run.
- **Free:** the scoring engine runs in the browser. No paid AI or API keys.
- **Demo:** add `?demo` to try it with made-up players.

`supabase/migration-programfit.sql` is a copy of the database change.
