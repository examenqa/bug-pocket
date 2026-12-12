# Bug Pocket icon review for EXA-206

The five SVGs in [assets/brand](../../../assets/brand) are the artwork supplied for the 1.1.2 follow-up. Keep their original paths, strokes and view boxes. The product and Store versions remain unchanged.

Run `npm run icons` from the checkout with the pinned development dependencies. Review [contact-sheet.png](contact-sheet.png) at 100% zoom. Each pair shows the actual PNG pixels at 1× on the left and 4× on the right. The left panel uses #F3F3F3 and the right panel uses #202020. The sheet shows identical base and scale-100 files once, and each identical plain and unplated pair once. The mark previews use the actual 34 and 44 px header sizes.

## Asset locations and replaced references

| Former location or use | Current source and consumer |
| --- | --- |
| `assets/icon.ico` for windows, notifications, tray and smoke | `getAssetPath` resolves `build/` in development and `resources/icons/` when packaged. All four main-process windows and notifications use `icon.ico`. Tray initialization and refresh use `tray-light.ico` or `tray-dark.ico`. The smoke, runtime compatibility and resource fixtures use the new paths. |
| `build/icon.ico` | Rebuilt from the tile at ten sizes. Builder, `win.icon` and the NSIS header use this path. Builder now edits the EXE resources directly. |
| `build/installerIcon.ico` and `build/uninstallerIcon.ico` | Both NSIS settings use `build/icon.ico`. The refreshed `build/installerSidebar.bmp` pairs the tile with the existing wordmark from `build/installerHeader.bmp`. |
| `src/renderer/public/favicon.ico` and `favicon.png` | `src/renderer/index.html` references the generated 512 px `build/icon.png`. Vite bundles that file. |
| `src/renderer/src/assets/bug-pocket-brand.svg` | `BrandMark` uses the supplied transparent marks. `App` and `QuickCaptureForm` explicitly pass light. The dark mark is reserved for 1.2. |
| `resources/bug-pocket-icon.png` and `src/renderer/src/assets/bug-pocket-icon.png` | Removed both unused copies. |
| Old `build/appx/` artwork from the favicon | Preserved all four filenames and added 20 scale and 30 target-size PNGs. There were no SmallTile or LargeTile inputs. The two [Partner Center uploads](../../../release-assets/store) are separate. |
| `scripts/generate-icons-from-svg.cjs` and the PowerShell favicon conversion | Replaced by `scripts/generate-icons.cjs`. The QA wrapper retains its startup XML checks and delegates artwork checks to `scripts/icon-assets.cjs`. |

## Windows executable and taskbar checks

Desktop and Store builds share `win.signAndEditExecutable: true` and `win.signExecutable: false`. Builder 26.18.1 edits the main EXE after `afterPack` and then calls `afterSign` even when signing is disabled. The latter runs a read-only check. The Store's separate notice hook still runs at `afterPack`.

Run `node scripts/verify-windows-icon.cjs "release-build/win-unpacked/Bug Pocket.exe"` to repeat the check on a desktop build. Substitute the Store staging path for the Store EXE. The checker reconstructs the ICO from the single RT_GROUP_ICON and the RT_ICON entries it references, then compares it byte for byte with `build/icon.ico`. It also checks the product name and file version.

For the December 12 follow-up, the previous desktop EXE, rebuilt desktop EXE and unsigned Store staging EXE all yielded the same ten-frame ICO as the source, SHA-256 `ec9114a874df63f9e3af00e64743e22c27cbab684ec5318104008f25bc80d56d`. The earlier PNG search could not establish which icon Windows used. The original `rcedit` hook had set the correct icon but left Electron's 45.6.1 file version. Both rebuilt EXEs report 1.1.1.

The desktop process keeps `com.bugpocket.app` for installed integration and startup preferences. On this machine, two stale Start shortcuts shared that identity. In a builder `win-unpacked` directory, Dashboard and Quick Capture set their own window ID `com.bugpocket.app.unpacked` before display. Both tell the shell to use icon index 0 of the running EXE and relaunch that same file. The installed Store identity remains `ExamenQA.BugPocket_tgn4dm49y0b56!BugPocket`. The shell properties were verified on both desktop windows in a disposable profile. Visual review of the taskbar and the next actual Store package remain separate checks.

## Desktop review

Use `release-build\win-unpacked\Bug Pocket.exe`. Inspect the file icon in Explorer, the window and taskbar icon, the sidebar, and Quick Capture. With Windows in Custom mode, switch the Windows mode separately from app mode. A light taskbar should show the navy shield and a dark taskbar the white shield. Check the result after resume too. No in-app dark theme is enabled.

## Pending for Vali's next Store build

Use the next approved source revision and its matching dependency lock, offline inputs and build hashes. The previous QA batch is pinned to an older revision and lockfile. Keep those historical receipts intact.

1. Run `node scripts/prepare-store-notices.cjs --verify-staged <unpacked-application-directory>` against the Store staging directory. The 54 AppX inputs and two listing images are checked in the checkout. The three ICOs must match the staged resources byte for byte.
2. Run `python scripts/verify-store-payload.py <unsigned-x64.appx>` from the matching checkout with Node on PATH. Verify that the package contains all 54 PNGs under `assets/`, three ICOs under `app/resources/icons/` and a nonempty `resources.pri`. Confirm that the listing artwork and retired files are absent.
3. Inspect the package's `AppxManifest.xml`. The package logo, visual elements and default tile must point to `assets\StoreLogo.png`, `assets\Square44x44Logo.png`, `assets\Square150x150Logo.png` and `assets\Wide310x150Logo.png`.
4. From a fresh extraction of that package, run the Windows SDK command `makepri.exe dump /if resources.pri /of resources-dump.xml /dt detailed`. Dump any additional scale indexes separately. Confirm each logical name has candidates for scales 100, 125, 150, 200 and 400. Check Square44x44Logo for target sizes 16, 20, 24, 30, 32, 36, 40, 44, 48, 60, 64, 72, 80, 96 and 256, each plain and with AlternateForm unplated. Match their paths to the packaged files. Keep the manifest and dumps with the release evidence.
5. Check the installed Start and taskbar icons at multiple display scales. Both should use the navy tile. Only the notification area should switch between transparent tray variants.
