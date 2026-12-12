# Bug Pocket icon review for EXA-206

The five SVGs in [assets/brand](../../../assets/brand) are the artwork supplied for the 1.1.2 follow-up. Keep their original paths, strokes and view boxes. The product and Store versions remain unchanged.

Run `npm run icons` from the checkout with the pinned development dependencies. Review [contact-sheet.png](contact-sheet.png) at 100% zoom. Each pair shows the actual PNG pixels at 1× on the left and 4× on the right. The left panel uses #F3F3F3 and the right panel uses #202020. The sheet shows identical base and scale-100 files once, and each identical plain and unplated pair once. The mark previews use the actual 34 and 44 px header sizes.

## Asset locations and replaced references

| Former location or use | Current source and consumer |
| --- | --- |
| `assets/icon.ico` for windows, notifications, tray and smoke | `getAssetPath` resolves `build/` in development and `resources/icons/` when packaged. All four main-process windows and notifications use `icon.ico`. Tray initialization and refresh use `tray-light.ico` or `tray-dark.ico`. The smoke, runtime compatibility and resource fixtures use the new paths. |
| `build/icon.ico` | Rebuilt from the tile at ten sizes. The top-level builder icon, `win.icon`, `scripts/patch-windows-icon.cjs` and NSIS header already use this path. |
| `build/installerIcon.ico` and `build/uninstallerIcon.ico` | Both NSIS settings use `build/icon.ico`. The refreshed `build/installerSidebar.bmp` pairs the tile with the existing wordmark from `build/installerHeader.bmp`. |
| `src/renderer/public/favicon.ico` and `favicon.png` | `src/renderer/index.html` references the generated 512 px `build/icon.png`. Vite bundles that file. |
| `src/renderer/src/assets/bug-pocket-brand.svg` | `BrandMark` uses the supplied transparent marks. `App` and `QuickCaptureForm` explicitly pass light. The dark mark is reserved for 1.2. |
| `resources/bug-pocket-icon.png` and `src/renderer/src/assets/bug-pocket-icon.png` | Removed both unused copies. |
| Old `build/appx/` artwork from the favicon | Preserved all four filenames and added 20 scale and 30 target-size PNGs. There were no SmallTile or LargeTile inputs. The two [Partner Center uploads](../../../release-assets/store) are separate. |
| `scripts/generate-icons-from-svg.cjs` and the PowerShell favicon conversion | Replaced by `scripts/generate-icons.cjs`. The QA wrapper retains its startup XML checks and delegates artwork checks to `scripts/icon-assets.cjs`. |

## Desktop review

Use `release-build\win-unpacked\Bug Pocket.exe`. Inspect the file icon in Explorer, the window and taskbar icon, the sidebar, and Quick Capture. With Windows in Custom mode, switch the Windows mode separately from app mode. A light taskbar should show the navy shield and a dark taskbar the white shield. Check the result after resume too. No in-app dark theme is enabled.

## Pending for Vali's next Store build

Use the next approved source revision and its matching dependency lock, offline inputs and build hashes. The previous QA batch is pinned to an older revision and lockfile. Keep those historical receipts intact.

1. Run `node scripts/prepare-store-notices.cjs --verify-staged <unpacked-application-directory>` against the Store staging directory. The 54 AppX inputs and two listing images are checked in the checkout. The three ICOs must match the staged resources byte for byte.
2. Run `python scripts/verify-store-payload.py <unsigned-x64.appx>` from the matching checkout with Node on PATH. Verify that the package contains all 54 PNGs under `assets/`, three ICOs under `app/resources/icons/` and a nonempty `resources.pri`. Confirm that the listing artwork and retired files are absent.
3. Inspect the package's `AppxManifest.xml`. The package logo, visual elements and default tile must point to `assets\StoreLogo.png`, `assets\Square44x44Logo.png`, `assets\Square150x150Logo.png` and `assets\Wide310x150Logo.png`.
4. From a fresh extraction of that package, run the Windows SDK command `makepri.exe dump /if resources.pri /of resources-dump.xml /dt detailed`. Dump any additional scale indexes separately. Confirm each logical name has candidates for scales 100, 125, 150, 200 and 400. Check Square44x44Logo for target sizes 16, 20, 24, 30, 32, 36, 40, 44, 48, 60, 64, 72, 80, 96 and 256, each plain and with AlternateForm unplated. Match their paths to the packaged files. Keep the manifest and dumps with the release evidence.
5. Check the installed Start and taskbar icons at multiple display scales. Both should use the navy tile. Only the notification area should switch between transparent tray variants.
