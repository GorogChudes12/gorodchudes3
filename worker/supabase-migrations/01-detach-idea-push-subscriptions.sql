-- Apply only after the preview Worker and push bridge have been configured.
-- The old idea_submissions table remains in place for the production site.
-- This removes only the FK that would prevent a D1-generated idea UUID from
-- receiving a push subscription. The legacy submit-idea flow still works.
ALTER TABLE public.idea_push_subscriptions
  DROP CONSTRAINT IF EXISTS idea_push_subscriptions_idea_id_fkey;
