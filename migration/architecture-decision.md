# Architecture decision: public content, media and private data

## Why not commit every photo/video to Git

This repository is public and uses GitHub Pages. Git records every upload and deletion as history. Removing an image from the current branch removes the current file, but the old blob remains in Git history; ordinary admin deletion therefore does not reclaim repository storage. Rewriting history on every deletion is unsafe for a live repository and still does not promise immediate physical reclamation by GitHub. GitHub recommends keeping repositories ideally below 1 GB and strongly recommends below 5 GB; individual Git objects are blocked above 100 MB.

## Chosen target

- **GitHub**: source code and a small public content manifest (members, committees, projects, album/story metadata and site text). The Worker updates this JSON through GitHub's API. The GitHub token stays in Worker secrets.
- **Cloudflare R2**: uploaded public media (photos and videos). The Worker streams uploads into R2 and deletes the actual object when it is no longer referenced. R2 has no internet egress charge on its current free tier, and the published free allowance is 10 GB-month, 1 million Class A operations and 10 million Class B operations per month.
- **Cloudflare D1**: private ideas/moderation, admin sessions and audit records, likes and analytics. Push subscription records stay in Supabase because Supabase is retained only for push delivery. Pending ideas and visitor data must never be committed to this public repository.
- **Cloudflare Worker**: public read API, authenticated admin API, upload/delete orchestration, validation, reference checks and cleanup.
- **Supabase**: push subscriptions and push delivery only in the target preview architecture. Worker admin login is independent of Supabase Auth. Production data, auth and storage remain untouched until the user explicitly approves the main-site migration.

## Free-tier guardrails

- Workers Free currently includes 100,000 requests/day and 10 ms CPU per request.
- D1 Free currently includes 5 million rows read/day, 100,000 rows written/day, 5 GB total account storage; the individual database hard limit is 10 GB.
- R2 Free currently includes 10 GB-month Standard storage, 1 million Class A and 10 million Class B operations/month; internet egress is free.
- These are quotas, not an unlimited guarantee. The project must monitor usage and fail safely rather than silently enable paid billing.

## Upload lifecycle

1. Admin requests upload authorization from the Worker.
2. Worker validates the admin session, allowed MIME type, size, and generates a random object key.
3. Media is written to R2.
4. The content manifest is updated in GitHub with the returned public media URL/key.
5. If manifest update fails, the Worker deletes the newly uploaded R2 object.
6. On record deletion, Worker removes the manifest reference and deletes an R2 object only when no remaining content record references it.

This preserves the admin workflow while allowing deleted media to actually release object storage, unlike Git history. The Worker also deduplicates uploads by SHA-256 and enforces a 6 GB project-level R2 cap. This leaves 4 GB-month of the published 10 GB-month free allowance for any other R2 use in the same account.
