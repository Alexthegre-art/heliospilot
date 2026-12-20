import { ArrowRight, FlaskConical, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { Language } from '../app/types';
import { label, localized, weekdayLabels } from './secondaryText';
import './secondary.css';

export function ScreenTitle({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <header className="secondary__heading">
      <div>
        <h1 className="screen-heading">{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </header>
  );
}

export function Panel({ title, icon, children, description, action, className = '' }: {
  title: string; icon?: ReactNode; children: ReactNode; description?: string; action?: ReactNode; className?: string;
}) {
  return (
    <section className={`secondary__panel ${className}`}>
      <header className="secondary__panel-header">
        <div>
          <h2>{icon}{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export function NumberField({ title, value, onChange, min = 0, max = 100, step = 1 }: {
  title: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number;
}) {
  return (
    <label className="secondary__field">
      <span>{title}</span>
      <input
        key={value}
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const entered = event.currentTarget.valueAsNumber;
          if (Number.isFinite(entered)) {
            const next = Math.min(max, Math.max(min, entered));
            event.currentTarget.value = String(next);
            if (next !== value) onChange(next);
          } else {
            event.currentTarget.value = String(value);
          }
        }}
      />
    </label>
  );
}

export function SelectField<T extends string>({ title, value, onChange, options }: {
  title: string; value: T; onChange: (value: T) => void; options: { value: T; label: string }[];
}) {
  const id = useId();
  return (
    <div className="secondary__field">
      <label htmlFor={id}>{title}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function Toggle({ title, checked, onChange }: { title: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="secondary__switch">
      <span>{title}</span>
      <input role="switch" type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

export function Segmented<T extends string>({ title, options, value, onChange }: {
  title: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void;
}) {
  return (
    <div className="secondary__segments" role="group" aria-label={title}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function DayPicker({ language, days, onChange }: { language: Language; days: number[]; onChange: (days: number[]) => void }) {
  return (
    <div role="group" aria-label={localized(language, 'Days of the week', 'Ημέρες εβδομάδας')} className="secondary__day-picker">
      {weekdayLabels(language).map(({ value, short, long }) => {
        const selected = days.includes(value);
        return (
          <button key={value} aria-label={long} type="button" aria-pressed={selected}
            onClick={() => onChange(selected ? days.filter((day) => day !== value) : [...days, value])}>
            {short.replace('.', '')}
          </button>
        );
      })}
    </div>
  );
}

const hourPattern = '(?:[01][0-9]|2[0-3]):[0-5][0-9]';
const validHour = new RegExp(`^${hourPattern}$`);

export function TimeInput({ value, onCommit, name, disabled }: { value: string; onCommit?: (time: string) => void; name?: string; disabled?: boolean }) {
  const [draft, setDraft] = useState(value);
  return (
    <input type="text" inputMode="numeric" autoComplete="off" name={name} pattern={hourPattern} value={draft}
      placeholder="HH:MM" disabled={disabled} maxLength={5} required
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, '').slice(0, 4);
        setDraft(digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && onCommit) {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        if (onCommit && draft !== value && validHour.test(draft)) onCommit(draft);
        else if (onCommit) setDraft(value);
      }}
    />
  );
}

export function TimeField({ language, title, value, onChange, midnightAllowed = false }: {
  language: Language; title: string; value: string; onChange: (value: string) => void; midnightAllowed?: boolean;
}) {
  return (
    <div className="secondary__field">
      <label className="secondary__field">
        <span>{title}</span>
        <TimeInput key={value} value={value} disabled={value === '24:00'} onCommit={onChange} />
      </label>
      {midnightAllowed && (
        <label className="secondary__checkbox">
          <input type="checkbox" checked={value === '24:00'} onChange={(event) => onChange(event.target.checked ? '24:00' : '23:45')} />
          {localized(language, 'End of day (24:00)', 'Τέλος ημέρας (24:00)')}
        </label>
      )}
    </div>
  );
}

export function AddButton({ title, onClick }: { title: string; onClick: () => void }) {
  return <button type="button" className="button secondary__button" onClick={onClick}><Plus size={17} />{title}</button>;
}

export function RemoveButton({ title, onClick }: { title: string; onClick: () => void }) {
  return <button type="button" className="secondary__icon-button" aria-label={title} title={title} onClick={onClick}><Trash2 size={17} /></button>;
}

export function LabLink({ language, onClick }: { language: Language; onClick: () => void }) {
  return (
    <button className="secondary__callout" type="button" onClick={onClick}>
      <span className="secondary__callout-icon"><FlaskConical size={21} /></span>
      <span><strong>{label(language, 'labOpen')}</strong><small>{label(language, 'labTeaser')}</small></span>
      <ArrowRight size={19} aria-hidden="true" />
    </button>
  );
}

export function DrawControl({ language, onDraw, pendingDrawL, disabled }: {
  language: Language; onDraw: (liters: number) => void; pendingDrawL: number; disabled: boolean;
}) {
  const [amount, setAmount] = useState('40');
  const id = useId();
  return (
    <form className="secondary__inline-form" onSubmit={(event) => {
      event.preventDefault();
      const liters = Number(amount);
      if (liters > 0) onDraw(liters);
    }}>
      <label className="secondary__field" htmlFor={id}>
        <span>{label(language, 'drawAmount')}</span>
        <input type="number" id={id} min={1} max={1000} required value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <button type="submit" className="button secondary__button" disabled={disabled}>{label(language, 'applyDraw')}</button>
      {pendingDrawL > 0 && <p role="status" className="secondary__full">{localized(language, `${pendingDrawL} L queued for the next step.`, `${pendingDrawL} L στο επόμενο βήμα.`)}</p>}
    </form>
  );
}
