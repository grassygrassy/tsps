# Contributions to RSPSApp/tsps

`index.html` is a single self-contained page: growth charts, a day-by-day stream of merged work by
content area, milestone cards and the list of contributors. It needs no server and no build step to
view. Avatars load from GitHub; everything else is embedded in the file.

The rest of this branch is the generator.

## Regenerating

Requirements: Node 20 or later, `git`, and the `gh` CLI signed in. Run everything from this folder,
with `<clone>` pointing at a checkout of the repository whose `origin/main` is up to date.

1. Export the history into `data/` (the folder is not committed, since it holds author emails):

   ```
   git -C <clone> log --first-parent -m --numstat --format=@@%H%x1f%cI%x1f%aI%x1f%ae%x1f%an%x1f%s origin/main > data/raw-mainline.txt
   git -C <clone> log --format=%H%x1f%cI%x1f%aI%x1f%ae%x1f%an%x1f%P origin/main > data/raw-commits.txt
   git -C <clone> rev-parse origin/main > data/ref.txt
   ```

2. `node collect-github.mjs RSPSApp/tsps <clone> origin/main` downloads pull requests, issues, stars,
   forks and the commit-author to GitHub login map. Finished files are kept; delete one to fetch it
   again.
3. `node build-data.mjs` writes `data/site-data.json` and one table of landed changes per time window
   in `data/chunks/`. `--tally` prints the numbers used to tune the grouping.
4. `node collect-github.mjs RSPSApp/tsps <clone> origin/main bodies` fetches the descriptions of the
   larger pull requests, then run `node build-data.mjs` again so the tables include them.
5. Milestones: `milestone-candidates.json` is a shortlist drawn from those tables,
   `node list-candidates.mjs` numbers it and checks every reference against the data, and
   `milestone-picks.json` is the curated selection with the final wording.
   `node build-milestones.mjs` joins the two into `milestones.json`.
6. `node build-html.mjs` inlines the data and milestones into `src/template.html` and writes
   `index.html`.

## How things are counted

- The page starts on 7 August 2026, the day the public repository was created. Earlier history is the
  baseline.
- Lines are counted on the main branch from first-parent diffs. Code and tests are separate from docs,
  data files and generated sources (any single file that gains 15,000 lines or more counts as data).
- Content areas follow the top-level folders of `server/plugins` and the game content folder. Tests,
  data and docs are counted with the code they were merged with, and a change that touches several
  areas is split between them.
- Contributors are GitHub accounts with a merged pull request or a commit on main. Automation accounts
  are left out, and authors with no linked GitHub account count toward the totals but are not named.
