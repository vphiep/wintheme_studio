import { useRef, useState, type ReactNode } from 'react';
import { Check, Clipboard, ClipboardPaste, Copy, Download, FileUp, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useI18n } from '../../../localization';
import { MAX_NAME, MAX_PROFILES, exportProfile, freeName, isModified, type Profile } from './storage';
import type { Personalization } from './usePersonalization';

type Message = { kind: 'ok' | 'bad'; text: string } | null;

/** Saved looks: open, save, rename, copy, delete, the one to start with, and files to share them. */
export function ProfileManager({ personal, accent }: { personal: Personalization; accent: string }) {
  const { t } = useI18n();
  const k = (key: string, params?: Record<string, string | number>) => t(`player-studio:profiles.${key}`, params);
  const { state, session } = personal;
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [pasting, setPasting] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const file = useRef<HTMLInputElement | null>(null);
  const full = state.profiles.length >= MAX_PROFILES;
  const draft = session!.draft.now;
  const openId = session!.profileId;

  const save = () => {
    personal.saveAs(name.trim() || k('newName'));
    setName('');
    setMessage({ kind: 'ok', text: k('saved') });
  };
  const importText = (text: string) => {
    if (full) return setMessage({ kind: 'bad', text: k('full', { count: MAX_PROFILES }) });
    const result = personal.importText(text);
    if (!result.ok) return setMessage({ kind: 'bad', text: k(`failed.${result.reason}`) });
    setPasting(null);
    setMessage({
      kind: 'ok',
      text: k('imported', { name: result.name }) + (result.problems.length ? ` ${k('corrected', { count: result.problems.length })}` : ''),
    });
  };
  const exportTo = async (profile: Profile, where: 'file' | 'clipboard') => {
    const text = exportProfile(profile);
    if (where === 'clipboard') {
      const copied = await navigator.clipboard.writeText(text).then(() => true, () => false);
      return setMessage(copied ? { kind: 'ok', text: k('copied') } : { kind: 'bad', text: k('copyFailed') });
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${profile.name.replace(/[<>:"/\\|?*]/g, '_')}.pinhub.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setMessage({ kind: 'ok', text: k('exported', { file: a.download }) });
  };

  return (
    <section data-fs-profiles>
      <header className="mb-3 px-1">
        <h2 className="text-[19px] font-semibold tracking-[-0.015em]">{t('player-studio:tab.profiles')}</h2>
        <p className="mt-0.5 text-[12px] leading-snug text-white/45">{k('hint')}</p>
      </header>

      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!full) save();
        }}
      >
        <input
          type="text"
          data-fs-profile-name
          value={name}
          maxLength={MAX_NAME}
          placeholder={k('namePlaceholder')}
          aria-label={k('namePlaceholder')}
          onChange={(e) => setName(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-full bg-white/[0.08] px-4 text-[13px] text-white outline-none placeholder:text-white/35 focus:bg-white/[0.14]"
        />
        <button
          type="submit"
          data-fs-profile-save-new
          disabled={full}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold text-black transition hover:brightness-110 disabled:opacity-40"
          style={{ background: accent }}
        >
          <Plus className="h-4 w-4" />
          {k('saveNew')}
        </button>
      </form>

      <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-[18px] bg-white/[0.065]">
        {!state.profiles.length && <li className="px-4 py-6 text-center text-[12.5px] text-white/45">{k('empty')}</li>}
        {state.profiles.map((p) => {
          const active = p.id === openId;
          const modified = active && isModified({ ...state, activeId: p.id }, draft);
          const isDefault = p.id === state.defaultId;
          return (
            <li key={p.id} data-fs-profile={p.name} data-active={active || undefined} className="px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-full"
                  style={active ? { background: accent, color: '#000' } : { boxShadow: 'inset 0 0 0 1.5px rgba(255,255,255,0.25)' }}
                >
                  {active && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
                {renaming?.id === p.id ? (
                  <input
                    type="text"
                    autoFocus
                    data-fs-profile-rename
                    maxLength={MAX_NAME}
                    value={renaming.name}
                    aria-label={k('rename')}
                    onChange={(e) => setRenaming({ id: p.id, name: e.target.value })}
                    onBlur={() => {
                      personal.rename(p.id, renaming.name);
                      setRenaming(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setRenaming(null);
                      }
                    }}
                    className="h-7 min-w-0 flex-1 rounded-[8px] bg-white/[0.12] px-2 text-[13.5px] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    data-fs-profile-open
                    title={k('open')}
                    onClick={() => {
                      personal.openProfile(p.id);
                      setMessage(null);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate text-[13.5px] text-white/[0.92]">{p.name}</span>
                    {(isDefault || modified) && (
                      <span className="block text-[11.5px] text-white/45">
                        {[isDefault && k('isDefault'), modified && k('modified')].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </button>
                )}
                {modified && (
                  <button
                    type="button"
                    data-fs-profile-update
                    onClick={() => {
                      personal.saveProfile();
                      setMessage({ kind: 'ok', text: k('saved') });
                    }}
                    className="h-7 shrink-0 rounded-full bg-white/[0.14] px-3 text-[12px] font-medium transition hover:bg-white/25"
                  >
                    {k('update')}
                  </button>
                )}
              </div>
              {deleting === p.id ? (
                <div className="mt-2 flex items-center gap-2 pl-7">
                  <span className="min-w-0 flex-1 text-[12px] text-white/70">{k('deleteAsk')}</span>
                  <SmallButton
                    id="delete-yes"
                    danger
                    onPress={() => {
                      personal.remove(p.id);
                      setDeleting(null);
                    }}
                  >
                    {k('delete')}
                  </SmallButton>
                  <SmallButton id="delete-no" onPress={() => setDeleting(null)}>
                    {k('keep')}
                  </SmallButton>
                </div>
              ) : (
                <div className="mt-1.5 flex items-center gap-0.5 pl-6">
                  <Icon id="default" label={k(isDefault ? 'unsetDefault' : 'setDefault')} on={isDefault} accent={accent} onPress={() => personal.setDefault(isDefault ? null : p.id)}>
                    <Star className={`h-3.5 w-3.5 ${isDefault ? 'fill-current' : ''}`} />
                  </Icon>
                  <Icon id="rename" label={k('rename')} onPress={() => setRenaming({ id: p.id, name: p.name })}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Icon>
                  <Icon id="duplicate" label={k('duplicate')} disabled={full} onPress={() => personal.duplicate(p.id, freeName(state.profiles, k('copyOf', { name: p.name })))}>
                    <Copy className="h-3.5 w-3.5" />
                  </Icon>
                  <Icon id="export" label={k('exportFile')} onPress={() => void exportTo(p, 'file')}>
                    <Download className="h-3.5 w-3.5" />
                  </Icon>
                  <Icon id="copy" label={k('exportCopy')} onPress={() => void exportTo(p, 'clipboard')}>
                    <Clipboard className="h-3.5 w-3.5" />
                  </Icon>
                  <Icon id="delete" label={k('delete')} onPress={() => setDeleting(p.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Icon>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex gap-2">
        <button type="button" data-fs-import-file onClick={() => file.current?.click()} className="flex h-9 flex-1 items-center justify-center gap-2 rounded-full bg-white/[0.09] text-[12.5px] font-medium transition hover:bg-white/[0.16]">
          <FileUp className="h-4 w-4" />
          {k('importFile')}
        </button>
        <button type="button" data-fs-import-paste aria-expanded={pasting !== null} onClick={() => setPasting((v) => (v === null ? '' : null))} className="flex h-9 flex-1 items-center justify-center gap-2 rounded-full bg-white/[0.09] text-[12.5px] font-medium transition hover:bg-white/[0.16]">
          <ClipboardPaste className="h-4 w-4" />
          {k('importPaste')}
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          data-fs-import-input
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (picked) void picked.text().then(importText, () => setMessage({ kind: 'bad', text: k('failed.not_json') }));
          }}
        />
      </div>
      {pasting !== null && (
        <div className="mt-2">
          <textarea
            data-fs-import-text
            value={pasting}
            onChange={(e) => setPasting(e.target.value)}
            placeholder={k('pasteHere')}
            aria-label={k('pasteHere')}
            rows={4}
            className="w-full resize-none rounded-[14px] bg-white/[0.08] px-3 py-2 font-mono text-[11.5px] text-white/85 outline-none placeholder:text-white/35 focus:bg-white/[0.12]"
          />
          <button type="button" data-fs-import-go disabled={!pasting.trim()} onClick={() => importText(pasting)} className="mt-1 h-8 w-full rounded-full bg-white/[0.14] text-[12.5px] font-medium transition hover:bg-white/25 disabled:opacity-40">
            {k('import')}
          </button>
        </div>
      )}
      {message && (
        <p role="status" data-fs-profile-message={message.kind} className={`mt-2 px-1 text-[12px] leading-snug ${message.kind === 'ok' ? 'text-white/70' : 'text-[#ff9f8a]'}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}

function Icon({ id, label, onPress, children, on = false, accent, disabled = false }: { id: string; label: string; onPress: () => void; children: ReactNode; on?: boolean; accent?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      data-fs-profile-action={id}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onPress}
      className="grid h-7 w-8 place-items-center rounded-full text-white/55 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-30"
      style={on ? { color: accent } : undefined}
    >
      {children}
    </button>
  );
}

function SmallButton({ id, danger = false, onPress, children }: { id: string; danger?: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      data-fs-profile-action={id}
      onClick={onPress}
      className={`h-7 rounded-full px-3 text-[12px] font-medium transition ${danger ? 'bg-[#ff453a] text-white hover:brightness-110' : 'bg-white/[0.14] hover:bg-white/25'}`}
    >
      {children}
    </button>
  );
}
