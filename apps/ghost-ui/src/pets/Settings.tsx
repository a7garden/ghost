import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowRight, Minus, Plus } from 'lucide-react';
import { SettingsGroup, SettingsLayout, SettingsRow, InlineError, Switch } from '../ui';
import { StateGlyph, type GlyphState } from '../components/agent/StateGlyph';
import { secureFormProposal } from '../features/decisionText';
import { handedOver } from '../features/ghostState';
import { modelSetup } from './modelSetup';
import { hostStatus } from '../features/hostStatus';
import { updateOffer, updatePollingPhase, type UpdateMonitor } from '../features/update/useUpdate';
import { useHost } from '../host/context';
import { useHostState } from '../host/store';
import { resumeSessionCookies, setResumeSessionCookies } from '../features/PreviousTabs';
import type { Preferences } from './preferences';
import { ModelSettings } from './ModelSettings';
import { modelDisplayName, modelShortName } from './ModelPicker';
import { ApprovalSettings, OwnerLanguageSettings } from './ApprovalSettings';
import { SearchField } from '../ui/search-field';
import { useCompact } from '../ui/adaptive';
import { isSettingsId, settingsFamily, settingsGroups, settingsPages, settingsParent, settingsPath, type SettingsId } from './settingsNavigation';
import { uiTerms } from '../uiText';
import '../ui/settings-frame.css';

type SettingsStatus = { glyph: GlyphState; label: string; count?: number };
type SettingsItem = typeof settingsPages[SettingsId] & { id: SettingsId; searchOnly?: boolean; status?: SettingsStatus; value?: string };
type IndexPosition = { scroll: number; query: string; row: string; advanced: boolean };
const indexPosition = (): IndexPosition | undefined => history.state?.settingsIndex;

const themes: { value: Preferences['theme']; label: string }[] = [
  { value: 'system', label: '시스템' }, { value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' },
];

function SettingsStatusMark({ status }: { status: SettingsStatus }) {
  return <span className="settings-status" title={status.label}>
    <StateGlyph state={status.glyph} size={15} accessibleLabel={status.count === undefined ? status.label : `${status.label} ${status.count}건`}/>
    {status.count !== undefined && <span className="settings-status__count" aria-hidden="true">{status.count}</span>}
  </span>;
}

function SettingsIndex({ items, select }: { items: SettingsItem[]; select(id: SettingsId): void }) {
  const [query, setQuery] = useState(() => indexPosition()?.query ?? '');
  const advancedId = useId();
  const [advanced, setAdvanced] = useState(() => indexPosition()?.advanced ?? false);
  const list = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const saved = indexPosition();
    if (!saved || !list.current) return;
    list.current.scrollTop = saved.scroll;
    document.getElementById(`settings-index-${saved.row}`)?.focus({ preventScroll: true });
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const matches = needle ? items.filter(item => `${item.label} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(needle)) : [];
  const row = (item: SettingsItem) => {
    const id = `settings-index-${item.id}`;
    const status = item.status && (item.status.count === undefined ? item.status.label : `${item.status.label} ${item.status.count}건`);
    const parent = settingsParent(item.id);
    const meta = [parent !== item.id && settingsPages[parent].label, status, item.value].filter(Boolean).join(' · ');
    return <button type="button" id={id} className="settings-index-row" key={item.id} aria-label={item.label}
      aria-describedby={meta ? `${id}-value` : undefined} onClick={() => {
        history.replaceState({ ...history.state, settingsIndex: { scroll: list.current?.scrollTop ?? 0, query, row: item.id, advanced } }, '');
        select(item.id);
      }}>
      <span className="settings-index-row__icon" aria-hidden="true">
        {item.status ? <StateGlyph state={item.status.glyph} size={18}/> : <item.icon size={18}/>}
      </span>
      <span className="settings-index-row__copy">
        <span className="settings-index-row__title">{item.label}</span>
        {meta && <span id={`${id}-value`} className="settings-index-row__value">{meta}</span>}
      </span>
      <ArrowRight className="settings-index-row__arrow" size={15} aria-hidden="true"/>
    </button>;
  };
  return <section ref={list} className="compact-settings-list ghost-widget-container" aria-label="설정 항목">
    <SearchField label="설정 찾기" value={query} onValueChange={setQuery}/>
    <div className="settings-index__groups">
      {needle ? matches.length ? <div className="settings-index__rows">{matches.map(row)}</div>
        : <p className="conversations__empty" role="status">일치하는 설정이 없습니다.</p>
        : settingsGroups.map(group => {
          const entries = items.filter(item => group.ids.includes(item.id));
          if (!entries.length) return null;
          const rows = <div className="settings-index__rows">{entries.map(row)}</div>;
          return group.folded
            ? <section key={group.label} className="settings-index-fold">
                <button type="button" aria-label={group.label} aria-expanded={advanced} aria-controls={advancedId}
                  aria-describedby={advanced ? undefined : `${advancedId}-hint`} onClick={() => setAdvanced(open => !open)}>
                  {group.label}
                  {!advanced && <span id={`${advancedId}-hint`}>{entries.map(item => item.label).join(' · ')}</span>}
                  {advanced ? <Minus size={16} aria-hidden="true"/> : <Plus size={16} aria-hidden="true"/>}
                </button>
                <div id={advancedId} hidden={!advanced}>{rows}</div>
              </section>
            : <section key={group.label} className="settings-index__group"><h2>{group.label}</h2>{rows}</section>;
        })}
    </div>
  </section>;
}

function BrowserSettings() {
  const [enabled, setEnabled] = useState(resumeSessionCookies);
  const [error, setError] = useState(false);
  function change(value: boolean) {
    try {
      setResumeSessionCookies(value);
      setEnabled(value);
      setError(false);
    } catch { setError(true); }
  }
  return <SettingsGroup title="Mac 브라우저" className="settings-ledger__group">
    <SettingsRow label="세션 쿠키 24시간 유지" htmlFor="resume-cookies"
      description="같은 대화에서 브라우저를 다시 열 때 로그인과 사이트 설정을 이어 씁니다. 개발 서버에는 적용되지 않습니다.">
      <Switch id="resume-cookies" checked={enabled} onCheckedChange={change}/>
    </SettingsRow>
    {error && <InlineError>이 Mac에 브라우저 설정을 저장하지 못했습니다.</InlineError>}
  </SettingsGroup>;
}

function GeneralSettings({ preferences, update, storageError, desktop }: { desktop: boolean; preferences: Preferences; update(patch: Partial<Preferences>): void; storageError: string }) {
  return <div className="settings-ledger appearance">
    <SettingsGroup title="화면" className="settings-ledger__group">
      <SettingsRow label="테마" className="settings-theme-row">
        <div className="theme-picker" role="radiogroup" aria-label="테마">
          {themes.map(theme => <button key={theme.value} type="button" role="radio" aria-checked={preferences.theme === theme.value}
            className="theme-picker__choice" data-theme-preview={theme.value} onClick={() => update({ theme: theme.value })}>
            <span className="theme-picker__window" aria-hidden="true"><i/><i/><i/></span>
            <span className="theme-picker__label">{theme.label}</span>
          </button>)}
        </div>
      </SettingsRow>
      <SettingsRow label="Ghost 움직임" htmlFor="animate-switch">
        <Switch id="animate-switch" checked={preferences.animate} onCheckedChange={animate => update({ animate })}/>
      </SettingsRow>
      {storageError && <InlineError className="mt-3">{storageError}</InlineError>}
    </SettingsGroup>
    {desktop && <BrowserSettings/>}
    <OwnerLanguageSettings/>
  </div>;
}

export function Settings({ tab: requested, providerId, navigate, preferences, updatePreferences, storageError, pages, monitor }: {
  tab: string | null;
  providerId: string | null;
  navigate: (path: string) => void;
  preferences: Preferences;
  updatePreferences: (p: Partial<Preferences>) => void;
  storageError: string;
  pages: Partial<Record<SettingsId, ReactNode>>;
  monitor: UpdateMonitor;
}) {
  const compact = useCompact();
  const { store } = useHost();
  const { state, connection, offlineSince } = useHostState(store);
  const host = hostStatus(connection, Boolean(state), offlineSince, Date.now());
  const update = useSyncExternalStore(monitor.subscribe, monitor.get, monitor.get);
  const offer = updateOffer(update.status, update.shell);
  const settings = state?.settings;
  const defaultModel = settings?.defaultModel;
  const modelProvider = settings?.providers.find(provider => provider.id === defaultModel?.provider);
  const missingProviders = settings?.providers.reduce((count, provider) => count + Number(!provider.hasCredential), 0) ?? 0;
  const missingAccounts = state?.connections?.reduce((count, account) => count + Number(!account.hasCredential), 0) ?? 0;
  const vaultRequests = state?.decisions.reduce((count, decision) =>
    count + Number(decision.state === 'pending' && !handedOver(decision) && Boolean(secureFormProposal(decision))), 0) ?? 0;
  const principal = state?.principal;
  const missingDevice = principal?.kind === 'device' && !state?.devices.some(device => device.id === principal.deviceId);
  const setup = state && modelSetup(state);
  const modelStatus: SettingsStatus | undefined = setup ? { glyph: 'attention', label: setup === 'providers' ? '제공자 연결 필요' : '기본 모델 미지정' }
    : state && !state.runtime.ready ? { glyph: 'failed', label: '대화 실행 불가' }
    : settings && !defaultModel ? { glyph: 'attention', label: '기본 모델 미지정' }
      : defaultModel && (!modelProvider || !modelProvider.models.some(model => model.id === defaultModel.model)) ? { glyph: 'attention', label: '기본 모델 확인 필요' }
        : missingProviders > 0 ? { glyph: 'attention', label: '제공자 인증 필요', count: missingProviders }
          : undefined;
  const statuses: Partial<Record<SettingsId, SettingsStatus>> = {
    models: modelStatus,
    providers: missingProviders ? { glyph: 'attention', label: '제공자 인증 필요', count: missingProviders } : undefined,
    host: host.state === 'offline' ? { glyph: 'failed', label: host.label }
      : host.state === 'reconnecting' && !host.quiet ? { glyph: 'attention', label: host.label } : undefined,
    update: offer && !updatePollingPhase(update.status?.phase) ? { glyph: 'verifying', label: '업데이트 가능' } : undefined,
    connections: missingAccounts ? { glyph: 'attention', label: '인증 정보 필요', count: missingAccounts } : undefined,
    vault: vaultRequests ? { glyph: 'attention', label: '금고 요청 대기', count: vaultRequests } : undefined,
    devices: missingDevice ? { glyph: 'failed', label: '이 기기의 등록 정보 없음' } : undefined,
  };
  const values: Partial<Record<SettingsId, string>> = {
    activities: '자동 활동 · 대화 예약',
    approvals: '자동 승인 · 승인 규칙',
    appearance: '화면 · 언어 · 음성',
    models: defaultModel ? (compact ? modelDisplayName : modelShortName)(settings, defaultModel) : undefined,
    host: statuses.host || host.quiet ? undefined : host.label,
    update: offer?.version ?? update.status?.current.version,
    devices: missingDevice ? undefined : principal?.kind === 'device' ? principal.name : state ? `등록 ${state.devices.length}대` : undefined,
  };
  const available = (id: SettingsId) => id !== 'desktop' || Boolean(pages.desktop);
  const tab = isSettingsId(requested) && available(requested) ? requested : 'team';
  const parent = settingsParent(tab);
  const parts = settingsFamily(tab)?.parts.filter(part => available(part.id)) ?? [];
  const indexItems = (Object.keys(settingsPages) as SettingsId[]).filter(available).map(id => ({
    id, ...settingsPages[id], status: statuses[id], value: values[id], searchOnly: id === 'host' || settingsParent(id) !== id,
  }));
  const orderedItems = settingsGroups.flatMap(group => group.ids.flatMap(id => indexItems.filter(item => item.id === id)));
  const select = (id: SettingsId) => navigate(settingsPath(id));
  if (compact && !requested) return <SettingsIndex items={[...orderedItems, ...indexItems.filter(item => item.searchOnly)]} select={select}/>;
  return <SettingsLayout className="ghost-settings--frame" pageTitle={settingsPages[parent].label}
    compactDetail={compact} wide={tab === 'team'} strings={{ navigationLabel: '설정 항목', contentLabel: '설정 내용' }}
    searchLabel="설정 찾기" searchEmptyLabel="일치하는 설정이 없습니다."
    sections={[...orderedItems, ...indexItems.filter(item => item.searchOnly)].map(item => {
      const group = settingsGroups.find(entry => entry.ids.includes(item.id));
      const groupParent = settingsParent(item.id);
      return { id: item.id, label: item.label, keywords: item.keywords, searchOnly: item.searchOnly, icon: <item.icon aria-hidden="true"/>, group: group?.label, folded: group?.folded,
        status: item.status && <SettingsStatusMark status={item.status}/>, value: item.value ?? (groupParent !== item.id ? settingsPages[groupParent].label : undefined) };
    })} foldedLabel={uiTerms.advanced} activeSection={parent} detailSection={tab} onSectionChange={id => { if (isSettingsId(id)) select(id); }}>
    {parts.length > 1 && <nav className="settings-parts" aria-label={`${settingsPages[parent].label} 세부 설정`}>
      {parts.map(part => <a key={part.id} href={`#${settingsPath(part.id)}`} aria-current={part.id === tab ? 'page' : undefined}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.preventDefault(); select(part.id);
        }}>{part.label}</a>)}
    </nav>}
    {pages[tab]}
    {(tab === 'models' || tab === 'providers') && <ModelSettings key={tab} page={tab} providerId={providerId}/>}
    {tab === 'approvals' && <ApprovalSettings/>}
    {tab === 'appearance' && <GeneralSettings desktop={!!pages.desktop} preferences={preferences} update={updatePreferences} storageError={storageError}/>}
  </SettingsLayout>;
}
