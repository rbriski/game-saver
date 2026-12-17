# Game Saver

Save full games from your Trace teams as MP4 files on Mac or Windows. Game Saver is an independent desktop app. Only download recordings you have permission to save.

## Download Game Saver 1.0.5

| Computer | Download |
| --- | --- |
| Windows PC (x64) | [game-saver-1.0.5-Setup.exe](https://github.com/rbriski/game-saver/releases/download/v1.0.5/game-saver-1.0.5-Setup.exe) |
| Mac with Apple silicon (M series) | [game-saver-1.0.5-arm64.dmg](https://github.com/rbriski/game-saver/releases/download/v1.0.5/game-saver-1.0.5-arm64.dmg) |

Choose one download. Each includes FFmpeg, so you don’t need a separate video converter or developer tools. [Release notes](https://github.com/rbriski/game-saver/releases/tag/v1.0.5)

<details>
<summary>SHA-256 checksums</summary>

```text
0432ee216acf6c3e76940f1a4157035083ce51809c843d181577ef40e05c89ee  game-saver-1.0.5-Setup.exe
2638c5fdd29ffe386277827c59f8c3f052eae24ca88a9d7e114f68b1fb0a2303  game-saver-1.0.5-arm64.dmg
```

</details>

**Windows.** Close any running copy and double-click **game-saver-1.0.5-Setup.exe**. It installs for your Windows account without administrator privileges and adds desktop and Start menu shortcuts. The installer, app launcher and uninstaller are signed. SmartScreen may still warn about a new release.

If you used the old Windows ZIP, the installer leaves that copy in place. Use the new shortcuts from now on. Check for any files you want to keep before removing the old extracted folder. To uninstall the installed copy, close Game Saver and remove it from **Settings → Apps**. Your downloaded games stay in their folder.

**Mac.** This release requires Apple silicon. Check **Apple menu → About This Mac** for an Apple M-series chip. Quit any running copy of Game Saver, open the DMG and drag **Game Saver.app** to **Applications**. Eject the disk image and open Game Saver from Applications. The app and disk image are signed with a Developer ID and notarized by Apple.

## Save your games

1. Choose **Sign in with Trace**. Enter your email and the code Trace sends you in the Trace window. Game Saver searches your teams and linked parent and child accounts. Sign in again each time you open the app.
2. Search by team, opponent or date (`YYYY-MM-DD`), or filter by year. Check individual games or choose **Select results**. Selections carry across searches. **Clear all** clears your selections without canceling queued downloads.
3. Check the destination before starting. The default is **Downloads → Trace Games**. Use **Change folder** to choose another location. Allow extra space for video segments and temporary files.
4. Choose **Download**. Two games can download at once. While they run, you can select more games and click **Add to queue**. Keep Game Saver open until the queue finishes.
5. Choose **Open folder** to find your MP4s. Game Saver skips files with matching names. To replace a file, move it out of the folder first.

## If a download stops

| What you see | What to do |
| --- | --- |
| **Waiting for connection…** | Leave Game Saver open. It retries automatically, with up to 30 seconds between attempts. If both active games are waiting, the queue waits too. |
| **Stopped** or a failed game | When the queue ends, unfinished games are selected again. Choose **Download** to retry them. |
| **No accessible video**, HTTP 403 or HTTP 404 | Check that the recording plays in Trace and that you’re signed in to the right account. Trace can list a game whose video is unavailable. |
| **Disk full** or a folder error | Free up space or choose a writable folder. Retrying in the original folder lets Game Saver reuse partial downloads. |
| **Incomplete video** or **MP4 conversion failed** | Retry the game. If it fails again, save diagnostics before closing the app. |

**Stop downloads** cancels active and queued games and keeps finished MP4s. To resume after closing the app, sign in, choose the same folder, select the unfinished games again and click **Download**. Game Saver checks the playlists and reuses matching video segments after verifying their checksums. Changed segment URLs can require a fresh download. MP4 assembly starts over.

Partial video stays in hidden `.game-saver-…` folders in the destination, even after sign-out. Game Saver clears those segments after a successful save or a failed conversion or duration check. To discard partial downloads, close Game Saver and remove only its `.game-saver-…` folders from that destination.

### Share a diagnostic report

Before signing out or quitting, click **Save diagnostics**. Review the text file before sharing it. Nothing is sent automatically. Include the game’s date and the message shown in its row so the recipient can identify the problem.

The report includes the app version, platform and up to 2,000 recent events with UTC timestamps, session game numbers, retries, segment counts and conversion results. It omits account information, team names, file paths and URLs.

## Recording availability

Game Saver depends on Trace’s current interface and your account permissions. Choose **Refresh games** if a lookup failed. Records marked as still processing are excluded. The app checks video availability when you start a download.

Game Saver checks up to six numbered periods and joins the available ones. A 403 or 404 response for a period’s initial playlist skips that period. A missing segment within an available period fails the download. Check the saved video’s length before relying on it. Highlights, encrypted playlists and other media formats are unsupported.

## Development and testing

On macOS, use Node 22.22.1 or compatible. Run `npm ci --force` to install the pinned FFmpeg binaries for all three target architectures. Use `npm start` for development, `npm test` for automated tests and `npm run build` to package the app into `dist/`. Packaging uses macOS codesign, ditto and zip. The standalone Python downloader is separate from the desktop app.

The build script creates two Mac ZIPs and an unsigned Windows folder and ZIP. For 1.0.5, the Apple silicon app was signed and packaged separately as a notarized DMG. The Windows release uses a separate NSIS packaging step with Microsoft Artifact Signing for the launcher, uninstaller and final installer. See [third-party notices](notices/README.txt) for licenses and FFmpeg versions. Matching FFmpeg source archives are included with the [1.0.4 release](https://github.com/rbriski/game-saver/releases/tag/v1.0.4).

For the packaged Apple silicon UI test, run `PW=/absolute/path/to/playwright node tests/desktop.cjs` with an existing Playwright installation. It uses simulated account and video responses.

For 1.0.5, all 13 automated tests passed. The Apple silicon app and DMG passed signature and notarization checks. The app ran for 30 seconds from the mounted DMG. Automated Windows Server 2022 tests verified a standard-user install, signatures and timestamps, shortcuts, Settings registration, a simulated upgrade, a 30-second launch and uninstall with a sample download preserved. These checks didn’t cover interactive sign-in or downloads, an upgrade from a previous release, Windows 11 or SmartScreen.
