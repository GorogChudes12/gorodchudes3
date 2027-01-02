# Migration requirements and data boundaries

## Public repository content

The following content is intended to be public and can be versioned in the GitHub repository:
- members and committee definitions;
- projects and public event descriptions;
- gallery albums and public story metadata;
- site text and public image references;
- public image files.

## Private server-side data

The following data must not be stored in this public repository:
- pending/rejected idea submissions and author details;
- administrator credentials, hashes, tokens, sessions;
- push subscription endpoints and encryption keys;
- private moderation/audit information.

These records require a private database (Cloudflare D1 is the proposed free-tier candidate) and Worker-only access.

## Upload and deletion contract

- Upload through the Worker only; never expose a GitHub token to the browser.
- Allow only approved MIME types and bounded file sizes.
- Use deterministic unique paths and reject path traversal.
- Write the file first, then update the content manifest. If the manifest update fails, delete the just-uploaded file as compensation.
- On deletion, remove the content reference and delete the current repository file. For shared assets, delete only after no references remain.
- GitHub commit history retains prior file blobs; deleting a file from the current tree does not immediately reclaim repository history storage. This limitation must be explained in the admin UI.
- Do not silently overwrite files. Use immutable names and explicit update/delete flows.

## Required acceptance tests

1. Unauthenticated public GET returns only public content.
2. Unauthenticated writes are rejected.
3. Admin A and Admin B can sign in; non-admins cannot.
4. Image upload appears on a second device after publication.
5. Editing public content is reflected for all visitors.
6. Deleting a record removes it from the public manifest and current repository tree.
7. Shared media is retained while referenced and deleted after the last reference is removed.
8. Failed content-manifest writes clean up orphan uploads.
9. Pending ideas remain private and moderation actions work.
10. Push notifications continue to work after content/auth migration.
11. Backups restore data without silently restoring deleted media.
12. The production repository is not modified until explicit user instruction.
