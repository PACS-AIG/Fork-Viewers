import React, { useRef } from 'react';
import { Icons, Input } from '@ohif/ui-next';

/**
 * pacsai (Rev 11 milestone 19, PR 3, 31 Dec 2026): the search at the top of radcopilot's series rail. The list narrows as
 * the reader types; Enter opens the first series left where they are reading, as a double-click on it does; Escape, or the
 * cross, has the whole list again. Enter and Escape give the caret back to where it was: the report's sentence, mostly.
 */
export function RailSearch({
  query,
  onQuery,
  onOpenFirst,
  giveBack,
}: {
  query: string;
  onQuery: (query: string) => void;
  /** False: there is none to open, and the reader goes on typing. */
  onOpenFirst: () => boolean;
  /** The focus back to what had it. */
  giveBack: (to: HTMLElement) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const leave = () => {
    const from = cameFrom.current;
    onQuery('');
    box.current?.blur();
    if (from?.isConnected) {
      giveBack(from);
    }
  };
  return (
    <div
      className="bg-bkg-low relative flex-none px-[6px] pt-[2px] pb-[4px]"
      data-cy="series-search"
    >
      <Icons.Search className="text-muted-foreground pointer-events-none absolute left-[10px] top-[8px] h-[12px] w-[12px]" />
      <Input
        ref={box}
        type="text"
        role="searchbox"
        aria-label="Find a series"
        title="Part of its name, its number, or its plane. Enter opens the first one left; Escape shows them all."
        placeholder="Find series"
        autoComplete="off"
        spellCheck={false}
        value={query}
        className="h-[24px] pl-[20px] pr-[18px] text-[12px]"
        onFocus={event => {
          const from = event.relatedTarget as HTMLElement | null;
          cameFrom.current = from === document.body ? null : from;
        }}
        onBlur={() => {
          // (the reader has gone on elsewhere: the cross, pressed later, takes no focus from there)
          cameFrom.current = null;
        }}
        onChange={event => onQuery(event.target.value)}
        onKeyDown={event => {
          // (an input method's own Enter and Escape are of the letters it is putting together)
          if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'Escape' || (query.trim() && onOpenFirst())) {
            leave();
          }
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Show all series"
          title="Show all series"
          data-cy="series-search-clear"
          className="text-muted-foreground hover:text-foreground absolute right-[8px] top-[5px] flex h-[18px] w-[18px] items-center justify-center"
          onMouseDown={event => event.preventDefault()}
          onClick={leave}
        >
          <Icons.Close className="h-[10px] w-[10px]" />
        </button>
      )}
    </div>
  );
}

export default RailSearch;
