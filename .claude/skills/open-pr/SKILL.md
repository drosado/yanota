---
name: open-pr
description: Branch, commit pending changes, perform a local review, open a draft PR (confirming title/description/labels first), then request a Copilot review, address its comments, push fixes, and reply to each comment. Use when the user asks to open a pull request, raise a PR, or "open-pr". "--no-review" skips the local review step; "--ready" opens the PR ready for review instead of as a draft.
---

# open-pr

End-to-end workflow to get the current working changes onto a branch, through a local review, into a draft pull request, and through the Copilot review.

The repository is public (`drosado/yanota`). There is no pre-commit hook, so run the checks in step 2 before pushing; CI (GitHub Actions) runs them again on the pull request, and both CI jobs must pass before it can merge.

## Steps

1. **Ensure a feature branch.** Look up the default branch with
   `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name` (it is `master` here, not
   `main`) and compare it with `git branch --show-current`. If you are on the default branch,
   create a new branch with a short, descriptive kebab-case name (e.g. `fix/<slug>`,
   `feat/<slug>`). If already on another branch, stay on it.

2. **Check, then commit pending changes.** `git status --short` to see what's changed.
   Before committing, run the checks that the repository does not run for you, and fix what fails:
   ```bash
   npm run typecheck
   npm test
   npm run test:e2e        # when the change touches src/ui/, the editor, sync, storage, or e2e/
   ```
   Run `shellcheck --severity=style --enable=all` on any `.sh` file in the change. Do NOT bump the
   `package.json` version.
   Stage the relevant files and commit with a clear message (subject + body explaining the why).
   Commit as `Daniel Rosado <1200681+drosado@users.noreply.github.com>`: GitHub rejects pushes whose
   commits carry the account's private email. If no identity is configured, pass it with
   `git -c user.name=… -c user.email=… commit`.
   Because the repository is public, check the staged diff for personal data or secrets (emails,
   tokens, Dropbox app keys, home paths) before committing.

3. **Push the branch.** `git push -u origin <branch>`. The remote is HTTPS with a repo-local `gh`
   credential helper; if the push is rejected for authentication, check `gh auth status` is
   logged into `drosado` rather than switching the remote to SSH (the machine's SSH key belongs to
   a different account).

4. Unless `--no-review` was specified, **get the working diff reviewed** for a summary of the
   changes and any potential issues. `/code-review` is user-invoked only — Claude cannot launch it
   from inside this skill. So ask the user to run `/code-review --fix` and wait for them; if they
   decline or want the workflow to run unattended, review the diff inline instead
   (`git diff origin/<default-branch>...HEAD`) against the conventions in the repo's `CLAUDE.md`.
   Either way, rerun the step 2 checks after any fix, commit, and push again. Put every finding on
   the **Review surfaces** below.

5. **Confirm PR title, description & labels, then open as a draft.** Draft the title and a
   structured body (Summary / Changes / Testing sections; Testing lists the commands you ran in
   step 2 and their results, and anything not verified, such as behaviour against real Dropbox),
   and list the repo's available labels:
   ```bash
   gh label list --limit 100
   ```
   **Use AskUserQuestion to verify the title and description with the user before opening**, and in
   the same call ask which labels to apply — one question with `multiSelect: true`, offering the
   repo's existing labels (suggest the ones that fit the change), plus a "none" option. Only ever
   offer real labels; never create one. "none" is a control choice, not a label — if the user picks
   it, or selects nothing at all, skip the `gh pr edit --add-label` call entirely rather than
   passing "none" through to the API. End the PR body with:
   ```
   🤖 Generated with [Claude Code](https://claude.com/claude-code)
   ```
   Open the PR **as a draft** against the default branch — `mcp__github__create_pull_request` with
   `draft: true` if the GitHub MCP server is available, otherwise
   `gh pr create --draft --base <default-branch>`. Draft is the default so the PR does not read as
   ready to merge before the Copilot review has been addressed; if `--ready` was specified, open it
   ready for review instead. Apply the chosen labels
   (`gh pr edit <number> --add-label "<a>,<b>"`). Note the PR number from the result.

6. **Request the Copilot review, then wait for it.** As of 2026-12-01 the `drosado` account has
   **no Copilot code review**: when the check below shows no request, say so and skip to step 11
   rather than polling. A draft PR does **not** get an automatic Copilot review, so the review
   must be requested explicitly. There is no MCP tool for this, and the REST
   `requested_reviewers` endpoint does **not** work for Copilot (it returns 200 while silently
   ignoring the bot). Use `gh` (2.106 supports `@copilot` here; 2.45 did not):
   ```bash
   gh pr edit <number> --add-reviewer @copilot
   ```
   This exits successfully even when GitHub drops the request (seen on PR #1, where the account
   has no Copilot code review), so check that the request exists. `gh pr view --json
   reviewRequests` is not enough: it returned `[]` there and cannot tell a dropped request from a
   bot it does not list. Ask GraphQL, which names bot reviewers:
   ```bash
   gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){
     pullRequest(number:$n){ reviewRequests(first:10){ nodes { requestedReviewer {
     __typename ... on Bot { login } ... on User { login } } } } } } }' \
     -f o=drosado -f r=yanota -F n=<number>
   ```
   Copilot was requested only if a `Bot` with login `copilot-pull-request-reviewer` is listed.
   `gh pr create --reviewer` does not accept `@copilot`, which is why the request is a separate
   call after the PR exists.

   If that command fails or the request is missing, fall back to the GraphQL `requestReviews` mutation with the
   bot's node id, which you can read from any earlier PR the bot has reviewed (it is stable per
   repo):
   ```bash
   gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){
     pullRequest(number:$n){ reviews(first:20){ nodes { author { login __typename
     ... on Bot { id } } } } } } }' -f o=drosado -f r=yanota -F n=<an-earlier-pr>
   gh api graphql -f query='mutation($pr:ID!,$b:ID!){ requestReviews(input:{pullRequestId:$pr,
     botIds:[$b], union:true}){ pullRequest { reviewRequests(first:10){ nodes { requestedReviewer {
     __typename ... on Bot { login } } } } } } }' -f pr="<PR_…>" -f b="<BOT_…>"
   ```
   The PR's own node id (`PR_…`) comes from `gh pr view <number> --json id`; confirm
   `copilot-pull-request-reviewer` appears in the mutation's returned `reviewRequests`. If neither route
   works, ask the user to request Copilot from the PR page on GitHub (Reviewers → Copilot); if
   they say Copilot review is not available on the account, say so and skip to step 11 rather
   than polling.

   Then wait about two minutes and check for the review; if it is still missing, check again every
   ~60s for **at least 10 minutes** until a review by `copilot-pull-request-reviewer[bot]` appears.
   Foreground `sleep` is blocked in this environment: wait with a Monitor until-loop (or a
   background command) that exits when the review exists. Read reviews with
   `mcp__github__pull_request_read` (`method: get_reviews`) or
   `gh api repos/drosado/yanota/pulls/<number>/reviews`.

   **Poll reviews, NOT check runs.** The `copilot-pull-request-reviewer` *check runs* stay `in_progress` even after the review has been submitted and its comments posted — the check-run status is not a reliable completion signal. A submitted review (and/or inline review comments) is the authoritative signal.

7. **Inspect review comments.** Fetch the inline comments together with their thread ids, which
   step 10 needs (`mcp__github__pull_request_read` `method: get_review_comments`, or with `gh`):
   ```bash
   gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){
     pullRequest(number:$n){ reviewThreads(first:100){ nodes { id isResolved path line
     comments(first:20){ nodes { databaseId author { login } body } } } } } } }' \
     -f o=drosado -f r=yanota -F n=<number>
   ```
   For each distinct finding:
   - If a real issue: fix it in the code, with a regression test where the behaviour is testable.
   - If not applicable: note the concrete reason (will go in the reply).
   If the reviewer left no inline comments (reviews are just overviews / `COMMENTED` with zero threads), there is nothing to address — report that.
   Mirror each comment and your resolution onto the **Review surfaces** below.

8. **Commit & push any fixes** resulting from the review (same checks and commit rules as step 2), then `git push`.

9. **Reply to every review comment** with your findings using the GitHub MCP server
   (`mcp__github__add_reply_to_pull_request_comment`) if available, otherwise
   `gh api repos/drosado/yanota/pulls/<number>/comments/<databaseId>/replies -f body='…'` with the
   comment's `databaseId` from step 7. When several comments map to one finding, reply to each with
   the same resolution. **Every reply MUST end with exactly:**
   ```
   (Comment by Claude)
   ```

10. **Resolve each conversation you replied to.** There is no MCP tool for this, so use the GraphQL `resolveReviewThread` mutation via `gh` CLI, passing the thread's node id (the `id` field — `PRRT_…` — from step 7):
    ```bash
    gh api graphql -f query='mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread { isResolved } } }' -f id="<PRRT_…>"
    ```
    Run it once per thread and confirm each returns `"isResolved": true`.

11. **Check CI, then ask whether to mark the PR ready for review.** Wait for the CI run on the
    latest push (`gh pr checks <number> --watch`, in the background or a Monitor loop); if a job
    fails, read its log (`gh run view <run-id> --log-failed`), fix, and push before asking. Report
    the CI result in the question. With the review addressed, use
    AskUserQuestion to ask the user whether to leave it as a draft or convert it to Ready for
    Review — it is their call, and often depends on verification this workflow can't do (behaviour
    against a real Dropbox account, other browsers, data written by older versions). If they say
    ready:
    ```bash
    gh pr ready <number>
    ```
    Skip this step if the PR was opened with `--ready`.

## Review surfaces

The local review (step 4) and the Copilot comments (step 7) both follow **Review surfaces** in
the global `~/.claude/CLAUDE.md`: tuios review notes and/or the live Hunk session, whichever is
present. Mirroring a comment there does not replace the GitHub reply in step 9. If that file has
no **Review surfaces** section, report the findings in the reply only.

## Notes

- Post PR replies only as part of *this* workflow (the user asked for them by invoking it). Outside an explicit instruction, never post to a PR unprompted.
- Use the GitHub MCP server (`mcp__github__*`) for GitHub interactions when it is available; otherwise use the `gh` commands given in each step.
- Never merge the PR.
- Report a concise summary back to the user: PR URL, what the review said, what you changed, and the replies you posted.
