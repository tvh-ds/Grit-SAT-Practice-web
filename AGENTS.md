# Environment and Deployment Rules
## Default Fix Workflow
For every fix:
- Create a new Git branch using the `codex/` prefix.
- Implement and verify the fix, then commit the intended changes.
- Push the branch to GitHub and merge it into the production branch.
- Complete the production deployment described below.
Requests to fix issues authorize this workflow, including pushing, merging, and deploying to production, unless the user explicitly requests a different scope.

## Production
In this project, **production** means:
- Push the intended code to GitHub.
- Deploy the frontend through Cloudflare Pages.
- Apply migrations and deploy Edge Functions to the main Supabase Cloud project named `sat-practice`.
- The production Supabase project reference is `ygqndcgpbtmewzkruyuq`.
Treat any GitHub push, Cloudflare deployment, or change to `ygqndcgpbtmewzkruyuq` as a production deployment. Before changing the production database or Edge Functions, explicitly verify that the target project reference is `ygqndcgpbtmewzkruyuq`. Apply migrations and deploy Edge Functions when required by the fix.
