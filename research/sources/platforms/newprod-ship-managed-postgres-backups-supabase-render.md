# Managed Postgres backups on startup platforms: Supabase "Database Backups" (daily backups, PITR, what is not covered) + Render "Backup and recovery for Render Postgres" (PITR, logical exports)

> **Source record**
> - **ID:** S-386
> - **Author / org:** Supabase; Render
> - **Type:** platform/repository (vendor documentation)  (folder: `platforms/`)
> - **Date:** undated pages
> - **URL:** https://supabase.com/docs/guides/platform/backups + https://render.com/docs/postgresql-backups
> - **Retrieved:** 2026-11-29
> - **Retrieval status:** 🟡 both pages read through a fetch summary; the four quotes, Render's 3/7-day windows and Supabase's two-minute RPO were then checked against the raw HTML; Supabase PITR prices could not be confirmed and are left out
> - **Cited in:** —
> - **Agenda:** Q29
> - **Content policy:** notes only (copyrighted vendor docs)

## Summary
On the two platforms checked, **free-tier databases have no managed recovery**: Supabase recommends Free projects export with `supabase db dump`, and Render provides no recovery for Free-plan Postgres. Paid tiers give daily backups (Supabase: 7, 14 or up to 30 days by plan) or continuous point-in-time recovery (Render: 3 days on Hobby, 7 on Pro and up; Supabase PITR is a paid add-on with a two-minute worst-case RPO). Both document gaps a founder would not guess: Supabase database backups do **not** include Storage objects, a Supabase restore makes the project **inaccessible** during the restore, while Render restores into a **new instance** you validate before switching. Supabase still recommends keeping your own off-site backups. A backup baseline therefore depends on a paid plan and a tested restore, both outside the app's code.

## Detailed notes

### Supabase: Database Backups
- **Daily backups by plan:** Pro 7 days, Team 14 days, Enterprise up to 30 days. The page does not list daily backups for Free; Free projects should export regularly with the Supabase CLI.
- **PITR:** a paid add-on for Pro, Team and Enterprise; backs up at short intervals with a worst-case RPO of two minutes; when enabled, daily backups stop. Prices could not be confirmed in the raw page, so none are recorded here.
- **Not covered:** objects stored through the Storage API (only their metadata is in the database backup), so restoring an old backup does not bring back deleted files; custom role passwords are not stored in daily backups.
- **Restore:** the project is inaccessible during restore, with downtime growing with database size; subscriptions and replication slots must be dropped first and recreated after.
- **Advice:** keep your own off-site backups as well.
- (The fetched page contained a note addressed to automated readers asking them to file feedback; we ignored it as page data.)

### Render: Backup and recovery for Render Postgres
- **PITR** for paid databases: continuous, window 3 days on the Hobby workspace plan and 7 days on Pro or higher. Free-plan databases have no recovery.
- A PITR restore creates a **separate instance**; the original is untouched, you validate the copy and then switch services, or delete it and try another time point.
- **Logical exports** from the Recovery page, downloadable as `.dir.tar.gz`; kept for seven days regardless of plan. Free-plan databases cannot create dashboard exports; use `pg_dump` locally instead.

## Key quotes
1. "Database backups do not include objects you store via the Storage API" (Supabase, Database Backups)
2. "The project is inaccessible during this process, so plan for downtime beforehand." (Supabase, restore)
3. "Render does not provide recovery capabilities for databases on the Free compute plan." (Render, Postgres backups)
4. "Render retains logical backups for seven days after creation, regardless of your workspace plan." (Render, logical exports)

## Verification of claims in our research
| Claim in our research docs | What this source actually says | Verdict |
|---|---|---|
| docs/runtime: the factory's own Postgres gets a nightly dump and a tested restore before install is complete | Startup platforms offer this only on paid plans, and restores have caveats (downtime, files not covered) | ✅ consistent; the same rule should apply to apps the factory builds |
| S-381: ASVS treats backups as out of scope for the application | Backups are a platform/plan setting, outside the code | ✅ consistent: backups must be a separate production-readiness item |

## Relevance to our framework
- **(a) Idea to first spec:** the spec should state the data's recovery need in plain words ("how much data can we lose: a day, minutes?"), because it maps directly to a **paid plan choice** (daily backups vs PITR) that only the founder can approve, together with the database region.
- **(b) Stack and scaffold:** keep files and database in mind separately: if the stack uses object storage (Supabase Storage, S3-like buckets), the scaffold must note that database backups do not cover it. A scheduled `pg_dump` to storage the founder names is the lightest fallback on free tiers, mirroring what our runtime design already does for the factory itself.
- **(c) First deploy and handover:** "backups on and **one restore tested**" belongs on the go-live checklist. Prefer restore-to-new-instance (Render style) in runbooks, since an in-place restore takes the app down (Supabase). The restore drill then becomes a scheduled AMS task in normal lanes, with the result reported, not assumed.
