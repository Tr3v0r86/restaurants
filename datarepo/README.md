# The shared list

A private repository that is the database of the restaurant app: one file, `db.json`. Every change is a commit, so the history is the backup. Keep this repository private.

## Set up once

1. Create a **private** repository and copy the contents of this folder into it, keeping the `.github` path.
2. In a checkout of the public code repository run `node tools/seed.mjs path/to/this-repo/db.json`. It never overwrites an existing file.
3. Commit `db.json` and the workflow, and push.
4. If the public code repository is not `<you>/restaurants`, add a repository variable `CODE_REPO` with its `owner/name` (Settings > Secrets and variables > Actions > Variables).
5. Check that Actions may write: Settings > Actions > General > Workflow permissions > Read and write.
6. Create a fine-grained personal access token limited to **this repository only**, with Repository permissions > **Contents: Read and write** and nothing else. Note its expiry date.
7. In the app open Connect, and paste `owner/name` and the token. It then shows the private link for the other phone. Send that link privately: it contains the token.

To end access from every phone, revoke the token on GitHub.

## Lookups

A short Maps link has no name in it, and a web page cannot follow it. The `Look up places` workflow follows each one after a phone saves, fills in the name and address, and commits. Run it by hand from the Actions tab if needed. It prints counts only.
