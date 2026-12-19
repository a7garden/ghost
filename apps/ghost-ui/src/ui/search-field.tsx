import { useRef, type KeyboardEventHandler, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { blurTouchSearchOnEnter } from './adaptive';
import './search-field.css';

/** Controlled search. A committed query can be cleared without leaving the input. */
export function SearchField({ label, value, onValueChange, inputRef, onKeyDown, placeholder = label, className = '' }: {
  label: string; value: string; onValueChange(value: string): void;
  inputRef?: RefObject<HTMLInputElement | null>; onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  placeholder?: string; className?: string;
}) {
  const local = useRef<HTMLInputElement>(null);
  const field = inputRef ?? local;
  const clear = () => { onValueChange(''); field.current?.focus({ preventScroll: true }); };
  return <div className={`search-field ${className}`}>
    <Search size={16} aria-hidden="true"/>
    <input ref={field} type="search" aria-label={label} placeholder={placeholder} value={value}
      autoComplete="off" enterKeyHint="search" onChange={event => onValueChange(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (value && event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation(); clear(); return;
        }
        blurTouchSearchOnEnter(event);
        onKeyDown?.(event);
      }}/>
    {value && <button type="button" aria-label="검색어 지우기" onClick={clear}><X size={16} aria-hidden="true"/></button>}
  </div>;
}
