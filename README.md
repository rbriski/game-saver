# Game Saver

Search for games across your Trace teams, choose the ones you want and save full games as MP4s. Game Saver is an independent desktop app for Mac and Windows.

## Download Game Saver 1.0.3

| Computer | Download |
| --- | --- |
| Mac with Apple silicon (M series) | [Mac ZIP](https://github.com/rbriski/game-saver/releases/download/v1.0.3/Game-Saver-darwin-arm64.zip) |
| Mac with an Intel processor | [Intel Mac ZIP](https://github.com/rbriski/game-saver/releases/download/v1.0.3/Game-Saver-darwin-x64.zip) |
| Windows PC (x64) | [Windows ZIP](https://github.com/rbriski/game-saver/releases/download/v1.0.3/Game-Saver-win32-x64.zip) |

On a Mac, choose **Apple menu → About This Mac** to check your chip. These builds include FFmpeg. You don't need to install any developer tools. macOS may block the app because it isn't notarized. Windows may warn about an unknown publisher.

## Quick start

1. Unzip the file for your computer. On Mac, open **Game Saver.app**. On Windows, use **Extract All**, keep the folder together and open **Game Saver.exe**.
2. Choose **Sign in with Trace**. Enter your own email and the code Trace sends you. The window closes when sign-in completes. A loading screen shows how many teams have been checked and how many games were found. Game Saver searches your own teams and linked family accounts.
3. Search by team, opponent or date (YYYY-MM-DD), or filter by year. Check individual games or choose **Select results**. Selections carry across searches. **Clear all** resets them.
4. Choose **Download**. While games are downloading, keep searching and selecting games, then click **Add to queue**. Two games can run at once. The next waiting game starts automatically when either finishes or fails. Keep Game Saver open until the queue finishes. **Open folder** shows the MP4s in Downloads → Trace Games unless you chose another folder.

Only save games you have permission to download. Allow extra disk space for temporary copies. **Clear all** only clears new selections. **Stop downloads** cancels active and queued games and keeps finished files. When the queue ends, failed and stopped games are selected again. In 1.0.3, clicking **Download** retries from the beginning. Files with matching names are skipped. Move a file out of the folder to replace it.

## Download recovery in 1.0.4 (local build)

- Leave Game Saver open during an outage. **Waiting for connection…** means it will keep retrying the affected request until it succeeds or you click **Stop downloads**. Each request has a 60-second timeout. The delay between attempts grows from half a second to 30 seconds. Two waiting games can hold both queue slots. HTTP 408, 429 and server errors get up to four attempts.
- Click **Download** to retry stopped or failed games. After reopening the app, sign in, choose the same folder and select the games again. Game Saver checks the playlists again and reuses matching, checksum-verified segments. Changed segment URLs may require downloading again. MP4 assembly starts over.
- Partial video data stays in the chosen folder in per-game `.game-saver-…` directories, even after sign-out. Allow space for segments, temporary video and the MP4. Game Saver removes cached segments on success or when conversion or duration checks reject the video. To discard unfinished downloads, close the app and remove its `.game-saver-…` directories from that folder.
- If a game fails, note the message in its row. For example, HTTP 403 indicates refused access and HTTP 404 indicates a missing resource. Before signing out or quitting, choose **Save diagnostics** and review the text file before sharing. It includes the latest 2,000 events with UTC times, session game numbers, platform, app version, retry details, segment counts and conversion results. It omits account information, team names, paths and URLs. Nothing is uploaded automatically.

## Limitations

The Mac builds are signed ad hoc. The Windows build is unsigned. No account data is packaged. Sign-in uses a temporary Electron browser session that clears on exit. The app relies on Trace's current web interface and account permissions. Trace may list games whose video files are missing. The library excludes records marked as not ready and shows the unavailable count. When Trace omits the video path, Game Saver uses the recording region, sport, storage provider, home team name and game ID. Original US East (us-east-1) recordings use the older unprefixed path. Playlist availability is checked when downloading.

The desktop app follows the full-game workflow in trace_dl.py. It checks up to six numbered periods, treats 403 and 404 playlist responses as unavailable, and joins available periods. Check the length before relying on a copy. Missing segments within a period fail the game. Encrypted playlists, highlights and other media formats are unsupported. Dates use Pacific time. Two games run concurrently with up to four segment requests each.

## Development on Mac

Use Node 22.22.1 or compatible and run `npm ci --force` to install the pinned FFmpeg binaries for all three target architectures. Run `npm start`, `npm test` and `npm run build`. Archives land in dist. Packaging uses macOS codesign, ditto and zip. For the Apple Silicon packaged UI regression test, run `PW=/absolute/path/to/playwright node tests/desktop.cjs` with an existing Playwright installation. It substitutes synthetic account and video responses.

The standalone Python downloader is separate from the app. The desktop archives include Electron and a separate FFmpeg executable from @ffmpeg-installer for the target platform. See [third-party notices](notices/README.txt) for versions and source archives.

## Signing a Windows release

The Mac build creates an unsigned portable ZIP. For a signed release, use a Windows machine or a Windows CI runner after packaging. Keep this step separate from local development builds.

1. Follow the [Microsoft Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) to create an account, validate the publisher and create a Public Trust certificate profile. Assign the signing identity the Artifact Signing Certificate Profile Signer role.
2. Follow [Microsoft’s SignTool setup](https://learn.microsoft.com/en-us/azure/artifact-signing/how-to-signing-integrations) for the x64 SDK tools, signing client, authentication and profile metadata. Extract `dist/Game-Saver-win32-x64.zip` into a fresh folder. Run PowerShell inside that folder with the x64 SignTool on PATH. Set `$dlib` and `$metadata` to the full paths of Azure.CodeSigning.Dlib.dll and metadata.json.
3. Sign and timestamp the final executable, verify the publisher, then create a separate archive containing the whole folder.

```powershell
signtool.exe sign /fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /dlib $dlib /dmdf $metadata ".\Game Saver.exe"
if ($LASTEXITCODE -ne 0) { throw "Signing failed" }
signtool.exe verify /pa /v ".\Game Saver.exe"
if ($LASTEXITCODE -ne 0) { throw "Signature verification failed" }
Compress-Archive -Path .\* -DestinationPath ..\Game-Saver-win32-x64-signed.zip
```

Test the extracted signed archive on Windows. Check the displayed publisher and any warnings for bundled executables such as `resources/ffmpeg.exe` separately. Signing the launcher only covers that file. [SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) can still trigger a warning for a new signed build.
