import { friendlyError, UserError } from '../../shared/userErrors';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, ChevronDown, Database, FileText, HelpCircle, Home, Keyboard, Settings as SettingsIcon, SlidersHorizontal } from 'lucide-react';
import type { ScreenshotResult, SettingsData } from '../../shared/types';
import { QuickCaptureDraft, QuickCaptureForm } from './components/QuickCaptureForm';
import { useSettings } from './hooks/useSettings';
import { useHashRoute } from './hooks/useHashRoute';
import { Dashboard } from './pages/DashboardPage';
import { BugDetailsView } from './pages/BugDetailPage';
import { activeSettingsTab, SettingsPage } from './pages/SettingsPage';
import { SnipOverlay } from './pages/SnipOverlay';
import { SupportModal, type SupportModalMode } from './components/shared/SupportModal';
import { ToastProvider, useToast } from './components/shared/ToastContext';
import { BrandMark } from './components/shared/BrandMark';
import { BackupFolderPrompt, backupReminder } from './components/shared/BackupFolderPrompt';
import { useDraftLifecycleBridge } from './hooks/useDraftLifecycleBridge';
import { bugDetailsRoute, resolveMainShellRoute } from '../../shared/navigation';

function CaptureRoute({ settings, refresh }: { settings: SettingsData; refresh: () => Promise<void> }) {
  const [attachments, setAttachments] = useState<ScreenshotResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const pendingRefresh = useRef(0);
  const [draftKey, setDraftKey] = useState('');
  const captureContext = useRef<import('../../shared/types').CaptureContext | null>(null);
  const showToast = useToast();

  useEffect(() => {
    let mounted = true;
    const recover = (): void => {
      const request = ++pendingRefresh.current;
      void window.bugPocket.getCaptureContext().then(context => {
        if (!context || !mounted || request !== pendingRefresh.current) return [];
        captureContext.current = context;
        setDraftKey(context.draftId);
        return window.bugPocket.getPendingCaptures();
      }).then(values => {
        if (mounted && request === pendingRefresh.current) setAttachments(values);
      }).catch(error => { if (mounted) showToast(friendlyError(error), 'error'); });
    };
    recover();
    const unsubscribeOpen = window.bugPocket.onOpenQuickCapture(() => { recover(); setFocusToken(current => current + 1); });
    const unsubscribeScreenshot = window.bugPocket.onScreenshotCaptured(recover);
    return () => { mounted = false; unsubscribeOpen(); unsubscribeScreenshot(); };
  }, [showToast]);

  const clearAttachments = async (): Promise<void> => {
    pendingRefresh.current += 1;
    await window.bugPocket.discardPendingCaptures();
    setAttachments([]);
  };

  const cancelDraft = async (): Promise<void> => {
    const request = ++pendingRefresh.current;
    await window.bugPocket.hideQuickCapture();
    if (request === pendingRefresh.current) setAttachments([]);
  };

  const saveDraft = async (draft: QuickCaptureDraft): Promise<void> => {
    setSaving(true);
    try {
      if (!captureContext.current) throw new UserError('CAPTURE_REOPEN');
      await window.bugPocket.createQuickBug({
        capture_context: captureContext.current,
        entry_type: 'Bug',
        application_id: draft.applicationId,
        module_id: draft.moduleId,
        environment_id: draft.environmentId,
        user_role_id: draft.userRoleId,
        note: draft.note,
        attachment_ids: attachments.map((attachment) => attachment.id)
      });
      setAttachments([]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <QuickCaptureForm
      key={draftKey}
      settings={settings}
      attachments={attachments}
      saving={saving}
      focusToken={focusToken}
      onConfigurePresets={() => window.bugPocket.openSettings('presets')}
      onTakeScreenshot={() => window.bugPocket.startScreenshotCapture()}
      onClearAttachments={clearAttachments}
      onSave={saveDraft}
      onCancel={cancelDraft}
      onCreateApplication={async (name) => {
        const application = await window.bugPocket.addApplication(name, '');
        await refresh();
        return application.id;
      }}
      onCreateModule={async (name, applicationId) => {
        const createdModule = await window.bugPocket.addModule(name, applicationId);
        await refresh();
        return createdModule.id;
      }}
      onCreateEnvironment={async (value) => {
        const option = await window.bugPocket.addEnvironment(value);
        await refresh();
        return option.id;
      }}
      onCreateUserRole={async (value) => {
        const option = await window.bugPocket.addUserRole(value);
        await refresh();
        return option.id;
      }}
    />
  );
}

const settingsNavItems = [
  { route: '/settings/general', label: 'General & Hotkeys', icon: Keyboard },
  { route: '/settings/presets', label: 'Capture Presets', icon: SlidersHorizontal },
  { route: '/settings/ai', label: 'AI Processing', icon: Bot },
  { route: '/settings/output', label: 'Output & Templates', icon: FileText },
  { route: '/settings/storage', label: 'Storage & Backups', icon: Database }
];

const howToGuideUrl = 'https://bugpocket.app/help';

function SupportPopover({ anchorRect, open, onClose, onSelectMode }: { anchorRect: DOMRect | null; open: boolean; onClose: () => void; onSelectMode: (mode: SupportModalMode) => void }) {
  const [hasFfmpegSource, setHasFfmpegSource] = useState(false);
  const showToast = useToast();
  useEffect(() => {
    let active = true;
    void window.bugPocket.hasFfmpegSource()
      .then(available => { if (active) setHasFfmpegSource(available); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  async function saveFfmpegSource(): Promise<void> {
    onClose();
    try {
      const folder = await window.bugPocket.copyFfmpegSource();
      if (folder) showToast('FFmpeg source and licence saved to ' + folder, 'success');
    } catch {
      showToast('Could not save FFmpeg source and licence. Check the chosen folder for an incomplete export.', 'error');
    }
  }

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open || !anchorRect) return null;

  const bottom = window.innerHeight - anchorRect.top + 4;
  const left = Math.max(12, anchorRect.left);
  const width = Math.max(220, anchorRect.width);

  return createPortal(
    <div className="support-popover-layer" role="presentation" onMouseDown={onClose}>
      <div className="support-popover" role="menu" aria-label="Help and support options" aria-describedby="help-backup-note" style={{ left, bottom, width }} onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" role="menuitem" onClick={() => onSelectMode('bug')}>Report a Bug</button>
        <button type="button" role="menuitem" onClick={() => onSelectMode('feature')}>Request a Feature</button>
        {hasFfmpegSource && <button type="button" role="menuitem" onClick={() => void saveFfmpegSource()}>FFmpeg source and licence</button>}
        <a href={howToGuideUrl} target="_blank" rel="noreferrer" role="menuitem" onClick={(event) => { event.preventDefault(); onClose(); void window.bugPocket.openExternalUrl(howToGuideUrl); }}>How-To Guide</a>
        <p id="help-backup-note" className="settings-helper">{backupReminder}</p>
      </div>
    </div>,
    document.body
  );
}

function MainShell({ route, navigate, settings, refresh }: { route: string; navigate: (route: string) => void; settings: SettingsData; refresh: () => Promise<void> }) {
  const shellRoute = resolveMainShellRoute(route);
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [supportModalMode, setSupportModalMode] = useState<SupportModalMode>('bug');
  const [isSupportPopoverOpen, setIsSupportPopoverOpen] = useState(false);
  const [supportAnchorRect, setSupportAnchorRect] = useState<DOMRect | null>(null);
  const supportButtonRef = useRef<HTMLButtonElement | null>(null);
  const [isSettingsExpanded, setIsSettingsExpanded] = useState(() => route.startsWith('/settings'));
  const settingsTab = shellRoute.view === 'settings' ? activeSettingsTab(route) : null;

  useEffect(() => {
    if (route.startsWith('/settings')) setIsSettingsExpanded(true);
  }, [route]);

  const closeBugDetails = (): void => {
    navigate('/dashboard');
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark theme="light" className="brand-logo" />
          <span className="brand-title-logo" aria-hidden="true">Bug Pocket</span>
        </div>
        <button
          className="nav"
          aria-current={shellRoute.view === 'dashboard' ? 'page' : undefined}
          onClick={() => navigate('/dashboard')}
        >
          <Home size={17} /> Dashboard
        </button>
        <div className="settings-nav-group">
          <button
            className="nav settings-parent"
            aria-expanded={isSettingsExpanded}
            onClick={() => {
              setIsSettingsExpanded((expanded) => !expanded);
              if (!route.startsWith('/settings')) navigate('/settings/general');
            }}
          >
            <SettingsIcon size={17} />
            <span className="nav-label-with-indicator">Settings</span>
            <ChevronDown className={isSettingsExpanded ? 'settings-chevron expanded' : 'settings-chevron'} size={15} />
          </button>
          {isSettingsExpanded && (
            <div className="settings-subnav" aria-label="Settings sections">
              {settingsNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.route}
                    className="settings-subnav-link"
                    aria-current={settingsTab && item.route === `/settings/${settingsTab}` ? 'page' : undefined}
                    type="button"
                    onClick={() => navigate(item.route)}
                  >
                    <Icon size={14} /> {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="sidebar-support-area">
          <button
            ref={supportButtonRef}
            className="nav support-nav"
            type="button"
            aria-haspopup="menu"
            aria-expanded={isSupportPopoverOpen}
            onClick={() => {
              setSupportAnchorRect(supportButtonRef.current?.getBoundingClientRect() ?? null);
              setIsSupportPopoverOpen((open) => !open);
            }}
          >
            <HelpCircle size={17} /> Help & Support
          </button>
        </div>
      </aside>
      <SupportPopover
        anchorRect={supportAnchorRect}
        open={isSupportPopoverOpen}
        onClose={() => setIsSupportPopoverOpen(false)}
        onSelectMode={(mode) => {
          setSupportModalMode(mode);
          setIsSupportPopoverOpen(false);
          setIsSupportModalOpen(true);
        }}
      />
      <SupportModal mode={supportModalMode} opener={supportButtonRef.current} open={isSupportModalOpen} onClose={() => setIsSupportModalOpen(false)} />
      {settings.backupFolderPromptPending && (
        <BackupFolderPrompt defaultPath={settings.defaultAutoBackupDirectoryPath} refresh={refresh} />
      )}
      <main className="content">
        {shellRoute.view === 'settings' ? (
          <SettingsPage settings={settings} refresh={refresh} route={route} />
        ) : shellRoute.view === 'dashboard' ? (
          <div className="dashboard-view">
            <Dashboard settings={settings} onSelect={(id) => navigate(bugDetailsRoute(id))} />
          </div>
        ) : shellRoute.view === 'bug' ? (
          <BugDetailsView key={`${settings.currentWorkspaceId ?? 'local'}:${shellRoute.bugId}`} bugId={shellRoute.bugId} settings={settings} onBack={closeBugDetails} />
        ) : null}
      </main>
    </div>
  );
}

export function App() {
  const { route, navigate } = useHashRoute();
  const { settings, refresh } = useSettings();
  useDraftLifecycleBridge();

  let content: React.ReactNode;
  if (route.startsWith('/capture')) content = <CaptureRoute settings={settings} refresh={refresh} />;
  else if (route.startsWith('/snip')) content = <SnipOverlay />;
  else content = <MainShell route={route} navigate={navigate} settings={settings} refresh={refresh} />;

  return (
    <ToastProvider suppressToast={route.startsWith('/snip')}>
      {content}
    </ToastProvider>
  );
}




