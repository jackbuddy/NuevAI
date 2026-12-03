# Open items that need the owner

Only things a person must do or decide. Older logs (prompt queue, audits, per-branch notes) were removed; they are in git history before the commit
that introduced this version. Verify an item is still true before acting.

## Run once
- **Delete the flagged rows** (hidden from retrieval, still in the table). Review, then delete:
  ```sql
  select chunk_id, metadata->>'source' as source, metadata->>'title' as title, metadata->>'flag_reason' as reason
  from document_chunks_v2 where metadata->>'superseded' = 'true' and metadata->>'flagged_at' is not null order by 4, 1;
  delete from document_chunks_v2 where metadata->>'superseded' = 'true' and metadata->>'flagged_at' is not null;
  ```
  (`python scripts/flag_rows.py --sql` prints the same.) Afterwards `python run_pipeline.py --stages chunk,index --additive-only --keep-expired --only-source nexus,google_doc`
  re-adds the credential-bearing chunks with the secrets removed. Other superseded rows are pruned with `python run_pipeline.py --stages index --dry-run`, then `--prune`.
- **Keyword search:** confirm `supabase/fts.sql` has been applied (GIN index + `search_chunks_fts`). Without it retrieval is vector-only (`FTS_ENABLED`, `rag.py`).
- **Production settings** (see README "Configuration and defaults"): set `PROXY_KEY` on both Vercel and Render, a private `WALL_SALT`, and `WALL_BYPASS_KEY` for your own testing.
- **Google ingest:** the OAuth consent screen must be "In production" or the refresh token expires after 7 days (README "Auto-ingestion").

## Content the assistant cannot answer yet (needs a document or a decision)
- Add/drop policy and deadline; how students book a Tutorial; late-work/grading policy; Honor Code text.
- Library and Writing & Research Center hours; cafe prices; IT help desk contact (the Wi-Fi password is intentionally never published).
- Finals / exam-week schedules (no source has them); a per-division dress code in one place.
- Athletics (ask athletics@nuevaschool.org): is spring golf boys-only or coed; are boys' flag football and ultimate frisbee interscholastic in 2026-27;
  post spring schedules (boys' volleyball, boys' tennis, golf, swim & dive, track, girls' beach volleyball) on the public calendar or share each team's Google Sheet;
  practice times exist only for basketball.
- Middle and Lower School contact lists (their resource boards are not indexed); Hillsborough bell schedules by class; tuition for 2027-28.
- Homecoming logistics, senior superlatives, AlphaGen: no documents indexed.
- Confirm the wording of the canned "who made you / are you approved" reply (`query_server.py`, IDENTITY): it says Nueva AI is a student project, not an official school service.

## Source conflicts to settle (accepted in `scripts/audit_known.json`; the audit fails if a new one appears)
- Oct 13 is "All School PD Day - SM" on one master-sheet tab and "Accreditation Work Day" on another; Memorial Day 2027 is on only one tab.
- "Fall Rooms" vs "Fall Roles" tabs disagree on rooms (the index follows Roles); the Course Offerings sheet and Roles disagree on who teaches what (only about 29 of 229 entries match).
- Eleven teachers appear only on the offerings sheet; 18 Roles-tab course names are typos or abbreviations of the catalog titles; two clubs lists differ (sheet 114 vs workbook 119).
- Girls Volleyball sheet lists some home games twice with different times (already past).

## Recurring
- Before Aug 1 each year: export the new master schedule and clubs workbooks and run `python run_pipeline.py --stages manual,chunk,index`
  (non-CI sources only get their `stale` flag recomputed by a local run).
- Start of each month: check `GET /lunch?campus=san_mateo`; if the cafe did not attach a PDF, use the manual drop in README "Cafe lunch menu".
- Open question for the cafe: the Hillsborough menu may list lunch on days the school calendar says no classes; the app shows the cafe's menu.

## Not built (decided or deferred)
- PDF/attachment text from forwarded emails; clearing the 6-hour answer cache when a new email arrives.
- Student rosters are never indexed (owner rule).
- A daily-refresh `sports` stage (suggested in the sports pass); today it is run by hand with `python run_pipeline.py --stages live,sports,chunk,index`
  then `python scripts/flag_sports_rows.py --apply`.
