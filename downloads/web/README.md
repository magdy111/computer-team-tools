# downloads/web - generated artifacts only

This folder is **not** the deployment. The live site is the repository root of this branch.

- `latest.zip` - the published web bundle (the Android shell installs from this).
- `web-version.json` - the manifest for that exact zip (size + sha256 of those bytes).

Everything else that used to be unpacked here was a stale copy of the site and was removed on
2026-12-30: it advertised v10.530 / cache v691 while the live site was on v10.639, and an agent
measured it and concluded the site was stale. Do not unpack the site here again, and never edit
these files by hand.
