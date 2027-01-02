# GitHub-backed content migration

This branch is an isolated migration workspace. It does not change the default branch or the production site.

## Target architecture

- GitHub repository: public site content JSON and public media files.
- Cloudflare Worker: authenticated write API. The browser never receives a GitHub token.
- Cloudflare D1: private submissions, moderation state, visitor likes and analytics. Pending ideas must never be written to this public repository.
- Supabase: retained only for Web Push delivery/subscription functionality until its notification flow is independently replaced and tested.
- GitHub Pages: existing static frontend.

## Safety rules

1. Never place a GitHub token, Cloudflare API token, admin password, or service-role key in frontend files.
2. Do not copy pending ideas or private admin data into the public GitHub repository.
3. Deleting content must remove references and current media files; Git history still retains old blobs until repository history is rewritten. Therefore GitHub is not an unlimited media archive.
4. Enforce image/video type and size limits in the Worker, not only in the browser.
5. Keep the existing Supabase project and production repository untouched until explicit migration approval.
6. All migration work happens on branch `migration/github-storage-2027`.

## Current audit

The existing admin CMS stores public content in Supabase `site_content`, media in Supabase Storage, ideas in `idea_submissions`, likes in `story_likes`, and visit analytics in `site_visits`. Admin login uses the `admin-login` Edge Function plus Supabase Auth. Push notifications use Supabase Edge Functions and subscription tables.

The migration must cover more than file upload: public content read/write, authentication, ideas, likes, analytics, notification integration, backups, and deletion/cleanup.
