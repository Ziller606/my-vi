# Publish To GitHub

## 1) Initialize/verify git

```bash
git status
```

## 2) Commit your work

```bash
git add .
git commit -m "Prepare my-vi for release with docs and packaging"
```

## 3) Create GitHub repo

Option A: GitHub web

- Create a new repository named `my-vi`
- Do not add README/gitignore/license if this repo already has files

Option B: GitHub CLI

```bash
gh repo create my-vi --private --source=. --remote=origin --push
```

Use `--public` if you want public visibility.

## 4) Push manually (if repo created on web)

```bash
git remote add origin https://github.com/<your-username>/my-vi.git
git branch -M main
git push -u origin main
```

## 5) Add release artifact

After `npm run dist:linux`, upload:

- `dist/my-vi-0.1.0.AppImage`

You can upload it from GitHub Releases UI, or with CLI:

```bash
gh release create v0.1.0 dist/my-vi-0.1.0.AppImage -t "v0.1.0" -n "Initial AppImage release"
```

## Recommended Repo Structure

- `README.md` (quick start + commands)
- `docs/` (architecture and workflow docs)
- source code
- package/build scripts
