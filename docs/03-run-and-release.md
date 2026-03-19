# Run And Release

## Development Run

```bash
npm install
npm run dev
```

This starts:

- Vite UI dev server
- Electron TypeScript watcher
- Electron app process

## Production Build

```bash
npm run build
```

Outputs:

- renderer build in `dist/`
- Electron build in `electron-dist/`

## Linux AppImage Packaging

```bash
npm run dist:linux
```

Output:

- `dist/my-vi-0.1.0.AppImage`

## Running Packaged App

```bash
./dist/my-vi-0.1.0.AppImage --no-sandbox
```

If you installed local launchers:

- App menu entry: `my-vi`
- Desktop shortcut: `~/Desktop/my-vi.desktop`

## Required System Tools

```bash
sudo apt update
sudo apt install -y ffmpeg playerctl
python3 -m pip install -U yt-dlp --break-system-packages
```

## Release Checklist

- `npm run lint`
- `npm run build`
- `npm run dist:linux`
- Verify app opens and downloads work
- Verify launcher/menu entry
