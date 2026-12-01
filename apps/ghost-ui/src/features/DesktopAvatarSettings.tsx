import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useHost } from '../host/context';
import { useHostState } from '../host/store';
import { desktopInvoke, initializeDesktopCompanion, isDesktopShell } from '../host/desktop';
import { Button, Checkbox, InlineError, SegmentedControl, Skeleton, Switch } from '../ui';
import { CompanionAvatar, companionPins } from '../companion/Avatar';
import { saveCompanionPreferences, useCompanionPreferences, type CompanionPreferences, type CompanionSize } from '../companion/preferences';
import { companionShellState } from '../companion/transport';
import '../companion/companion.css';

export default function DesktopAvatarSettings() {
  const { store } = useHost();
  const { state } = useHostState(store);
  const { preferences, error: storageError } = useCompanionPreferences();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [multiPin, setMultiPin] = useState<boolean | null>(null);
  const { available, selected, visible } = companionPins(state?.ghosts ?? [], preferences.ghostIds);
  const shown = multiPin ? visible : visible.slice(0, 1);
  useEffect(() => {
    if (!isDesktopShell()) return;
    const report = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));
    void initializeDesktopCompanion().catch(report);
    void companionShellState().then(result => setMultiPin(result.multiPin)).catch(report);
  }, []);
  if (!isDesktopShell()) return null;

  const update = async (patch: Partial<CompanionPreferences>) => {
    if (saving) return;
    setSaving(true); setError('');
    const next = { ...preferences, ...patch };
    try {
      saveCompanionPreferences(next);
      if (patch.enabled !== undefined) {
        try { await desktopInvoke('companion_set', { visible: next.enabled }); }
        catch (reason) { saveCompanionPreferences(preferences); throw reason; }
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : '아바타 설정을 저장하지 못했습니다.'); }
    finally { setSaving(false); }
  };
  return <section className="desktop-avatar-settings" aria-label="데스크톱 아바타">
    <header className="desktop-avatar-heading">
      <label htmlFor="desktop-avatar-enabled">데스크톱에 표시</label>
      <Switch id="desktop-avatar-enabled" checked={preferences.enabled} disabled={saving} onCheckedChange={enabled => void update({ enabled })}/>
    </header>
    <div className="desktop-avatar-workbench">
      <div className="desktop-avatar-preview" role="img" aria-label="데스크톱 아바타 미리보기">
        {state ? <div className="desktop-avatar-preview-row">
          {shown.map(ghost => <CompanionAvatar key={ghost.id} ghost={ghost} state={state} preferences={preferences}/>)}
        </div> : <Skeleton className="size-20 rounded-full" aria-hidden="true"/>}
      </div>
      <div className="desktop-avatar-controls">
        <fieldset className="desktop-avatar-field" aria-describedby="desktop-avatar-pin-hint">
          <legend>고정할 Ghost</legend>
          {available.map(ghost => {
            const checked = multiPin ? selected.includes(ghost) : shown[0] === ghost && selected.includes(ghost);
            return <label className="desktop-avatar-pin" key={ghost.id}>
              <Checkbox checked={checked} disabled={saving || multiPin === null} onCheckedChange={pin => {
                const ghostIds = selected.map(item => item.id);
                void update({ ghostIds: !multiPin ? (pin === true ? [ghost.id] : []) :
                  pin === true ? [...ghostIds, ghost.id] : ghostIds.filter(id => id !== ghost.id) });
              }}/>
              {ghost.name}
            </label>;
          })}
          <p id="desktop-avatar-pin-hint">{multiPin === false ? 'Ghost 앱을 업데이트하면 여러 Ghost를 고정할 수 있습니다. ' : ''}
            고정한 Ghost가 없으면 메인 Ghost가 표시됩니다.</p>
        </fieldset>
        <div className="desktop-avatar-field"><span id="desktop-avatar-size-label">크기</span>
          <SegmentedControl<CompanionSize> aria-label="크기" value={preferences.size} onValueChange={size => void update({ size })}
            options={[{ value: 's', label: '작게', disabled: saving }, { value: 'm', label: '보통', disabled: saving }, { value: 'l', label: '크게', disabled: saving }]}/>
        </div>
        <div className="desktop-avatar-bubble-control"><label htmlFor="desktop-avatar-bubble">일 표시</label>
          <Switch id="desktop-avatar-bubble" checked={preferences.bubble} disabled={saving} onCheckedChange={bubble => void update({ bubble })}/>
        </div>
        <Button variant="outline" className="desktop-avatar-reset" disabled={saving} onClick={() => {
          setError('');
          void desktopInvoke('companion_reset_position').catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
        }}><RotateCcw size={14}/>위치 초기화</Button>
      </div>
    </div>
    {(error || storageError) && <InlineError>{error || storageError}</InlineError>}
  </section>;
}
