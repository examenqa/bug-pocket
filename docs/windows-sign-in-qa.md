# EXA-215 item 10 · Windows sign-in checks for 1.1.2

## How Windows identifies the launch

* The packaged Windows desktop app uses Electron's `setLoginItemSettings` with the process AUMID `com.bugpocket.app`. The current user's Run command is `"<full path>\Bug Pocket.exe" --background-start`. Check the exact command and Windows approval. Electron 45 can return an empty `launchItems.args` for a switch even when `getLoginItemSettings({ args: ['--background-start'] }).openAtLogin` matches.
* The Store package uses `build/appx-startup.xml` via `customExtensionsPath`. The builder's automatic extension is off. The native bridge checks the package identity and reads [Windows activation arguments](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/get-activation-info-for-packaged-apps) once before Electron takes the lock. It checks `ActivationKind.StartupTask` and `StartupTaskActivatedEventArgs.TaskId == BugPocketStartup`. Only the [first call](https://learn.microsoft.com/en-us/uwp/api/windows.applicationmodel.appinstance.getactivatedeventargs) receives the arguments. Never consume them in a separate probe. The enabled state alone says nothing about the current launch.
* Both senders pass their launch information through [Electron's single-instance lock](https://www.electronjs.org/docs/latest/api/app#apprequestsingleinstancelockadditionaldata). Either build can hold the lock. A second automatic launch must leave the current window and focus alone. A manual launch must bring the Dashboard forward.

## Installed Store acceptance

Run these checks as **AMIGO\BugPocketQA** during 1.1.2 packaging. Record the Windows build, package version, startup states, process paths, PIDs, timestamps and what appeared at sign-in. Keep the Store-only check separate from coexistence testing.

1. On the QA account, start with no competing desktop startup entry and no running Bug Pocket. Inspect the installed candidate in PowerShell.

   ```powershell
   $p = Get-AppxPackage -Name ExamenQA.BugPocket
   $p | Select-Object PackageFamilyName, Version, InstallLocation
   $manifest = Get-AppxPackageManifest -Package $p.PackageFullName
   $manifest.Package.Applications.Application.OuterXml
   Test-Path -LiteralPath (Join-Path $p.InstallLocation 'app\resources\store-startup\bug_pocket_store_startup.node')
   ```

   Expect family `ExamenQA.BugPocket_tgn4dm49y0b56`, application ID `BugPocket`, the packaged bridge and exactly one `windows.startupTask`. Expect `BugPocketStartup`, `Enabled="false"`, `Windows.FullTrustApplication` and `app\Bug Pocket.exe`. Confirm the Store app creates no desktop Run value or Startup shortcut.

2. Launch from Start. Expect the Dashboard, including on first use. Open **Settings → General → Start with Windows**. On a fresh install expect off. On upgrade from an opted-in 1.1.1 install verify that the Windows choice survives. Enable it if needed. Confirm **Bug Pocket** by Examen QA is enabled in Task Manager → Startup apps.
3. Quit from the tray, sign out of Windows and sign back in. Do not open Bug Pocket manually. Watch through startup, including delayed startup apps. Expect one tray icon, possibly in overflow, with no splash, taskbar window, Dashboard, Settings, first-run dialog, Quick Capture or focus change. Confirm the main process path belongs to the installed package. A desktop copy alone cannot establish Store acceptance.
4. Exercise the configured Quick Capture shortcut and tray double-click. Close Quick Capture. Verify the screenshot shortcut opens the overlay and Escape cancels it. Open from Start while still in the tray. Expect the same main PID and one focused Dashboard. Close to tray and test the Dashboard shortcut. Quit, then start manually and confirm the Dashboard opens again with startup still enabled.
5. Disable the task in Windows Startup apps. Verify the app reports the Windows restriction, leaves it disabled after restart and stays absent at the next sign-in. Re-enable in Windows and test explicit app opt-out. Confirm the task turns off and stays off.
6. For coexistence, enable a fixed desktop test build and the Store task in the QA account. Quit both and repeat sign-in. Check both launches in the Windows Shell-Core/Operational log and identify which process remains. Require one tray icon and no window or focus change even after the second launch. Check both arrival orders when possible. Record any unobserved order. Launch each copy manually from the tray state and confirm one Dashboard comes forward. Restore the QA account's original startup choices afterward.

A missing tray icon, an unknown activation warning at sign-in, a second persistent instance, or any window flash fails the check. Retain the relevant startup log lines and launch order for diagnosis.
