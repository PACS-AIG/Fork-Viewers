import React from 'react';
import PropTypes from 'prop-types';
import classnames from 'classnames';
import { ThumbnailList } from '../ThumbnailList';

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../Accordion';
import { Tooltip, TooltipContent, TooltipTrigger } from '../Tooltip';

// Comparison-role dot: green = current (report target), amber = prior. Color is
// reinforced by the row's date/description and a hover title (not color alone).
const STUDY_ROLE_DOT: Record<string, { color: string; title: string }> = {
  current: { color: '#34D399', title: 'Current study (report target)' },
  prior: { color: '#FBBF24', title: 'Prior study' },
};

const StudyItem = ({
  date,
  description,
  numInstances,
  modalities,
  isActive,
  onClick,
  isExpanded,
  displaySets,
  // pacsai (milestone 19, PR 3): what the rail says in place of the series, where none is left of a search.
  note,
  activeDisplaySetInstanceUIDs,
  onClickThumbnail,
  onDoubleClickThumbnail,
  onClickUntrack,
  viewPreset = 'thumbnails',
  ThumbnailMenuItems,
  StudyMenuItems,
  StudyInstanceUID,
  studyRole,
}: withAppTypes) => {
  const roleDot = studyRole ? STUDY_ROLE_DOT[studyRole] : undefined;
  // pacsai (phase 1 PR 4): in the series rail a study is one compact row (the
  // date, then its role dot and modalities), the whole of it, image count
  // included, on hover. The dot sits on the second line so the date keeps its
  // full width.
  const isRail = viewPreset === 'rail';
  const railRow = (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className="flex h-[36px] w-full min-w-0 flex-col items-start justify-center text-[12px]"
          data-rail-study=""
        >
          <span className="w-full overflow-hidden truncate whitespace-nowrap text-left text-white">
            {date}
          </span>
          <div className="text-muted-foreground flex w-full min-w-0 items-center gap-1 text-[11px]">
            {roleDot && (
              <span
                className="inline-block h-2 w-2 flex-none rounded-full"
                style={{ backgroundColor: roleDot.color }}
              />
            )}
            <span className="overflow-hidden truncate whitespace-nowrap">{modalities}</span>
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent side="right">
        <div className="max-w-[260px]">
          <div>
            {roleDot ? `${roleDot.title}: ` : ''}
            {date}
          </div>
          {description && <div>{description}</div>}
          <div className="text-muted-foreground text-[11px]">
            {modalities}
            {numInstances ? ` · ${numInstances} images` : ''}
          </div>
        </div>
      </TooltipContent>
    </Tooltip>
  );
  return (
    <Accordion
      type="single"
      collapsible
      // Controlled by `isExpanded` (the panel's single source of truth). Previously the
      // radix accordion kept its OWN open/closed state (seeded once via defaultValue)
      // WHILE the app also toggled expansion through the root onClick -> onClickStudy.
      // Two independent state machines for one accordion drifted out of sync, so a
      // study would expand then immediately collapse, with every-other-click going
      // dead. Driving radix from `value`/`onValueChange` keeps a single source of truth.
      value={isExpanded ? 'study-item' : ''}
      onValueChange={() => onClick()}
    >
      <AccordionItem value="study-item">
        <AccordionTrigger
          className={classnames('hover:bg-accent bg-popover group w-full rounded', {
            'border-l-2 border-l-[#34D399]': studyRole === 'current',
          })}
        >
          {isRail ? (
            railRow
          ) : (
            <div className="flex h-[40px] w-full flex-row overflow-hidden">
              <div className="flex w-full flex-row items-center justify-between">
                <div className="flex min-w-0 flex-col items-start text-[13px]">
                  <Tooltip>
                    <TooltipContent>{date}</TooltipContent>
                    <TooltipTrigger className="w-full">
                      <div className="flex h-[18px] w-full max-w-[160px] items-center gap-1.5 text-left">
                        {roleDot && (
                          <span
                            title={roleDot.title}
                            className="inline-block h-2 w-2 flex-none rounded-full"
                            style={{ backgroundColor: roleDot.color }}
                          />
                        )}
                        <span className="overflow-hidden truncate whitespace-nowrap text-white">
                          {date}
                        </span>
                      </div>
                    </TooltipTrigger>
                  </Tooltip>
                  <Tooltip>
                    <TooltipContent>{description}</TooltipContent>
                    <TooltipTrigger className="w-full">
                      <div className="text-muted-foreground h-[18px] w-full overflow-hidden truncate whitespace-nowrap text-left">
                        {description}
                      </div>
                    </TooltipTrigger>
                  </Tooltip>
                </div>
                <div className="text-muted-foreground flex flex-col items-end pl-[10px] text-[12px]">
                  <div className="max-w-[150px] overflow-hidden text-ellipsis">{modalities}</div>
                  <div>{numInstances}</div>
                </div>
                {StudyMenuItems && (
                  <div className="ml-2 flex items-center">
                    <StudyMenuItems StudyInstanceUID={StudyInstanceUID} />
                  </div>
                )}
              </div>
            </div>
          )}
        </AccordionTrigger>
        <AccordionContent
          onClick={event => {
            event.stopPropagation();
          }}
        >
          {isExpanded && note && (
            <div
              className="text-muted-foreground px-[8px] py-[6px] text-[11px]"
              data-cy="series-search-none"
            >
              {String(note)}
            </div>
          )}
          {isExpanded && displaySets && (
            <ThumbnailList
              thumbnails={displaySets}
              activeDisplaySetInstanceUIDs={activeDisplaySetInstanceUIDs}
              onThumbnailClick={onClickThumbnail}
              onThumbnailDoubleClick={onDoubleClickThumbnail}
              onClickUntrack={onClickUntrack}
              viewPreset={viewPreset}
              ThumbnailMenuItems={ThumbnailMenuItems}
            />
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};

StudyItem.propTypes = {
  date: PropTypes.string.isRequired,
  description: PropTypes.string,
  modalities: PropTypes.string.isRequired,
  numInstances: PropTypes.number.isRequired,
  isActive: PropTypes.bool,
  onClick: PropTypes.func.isRequired,
  isExpanded: PropTypes.bool,
  displaySets: PropTypes.array,
  note: PropTypes.string,
  activeDisplaySetInstanceUIDs: PropTypes.array,
  onClickThumbnail: PropTypes.func,
  onDoubleClickThumbnail: PropTypes.func,
  onClickUntrack: PropTypes.func,
  viewPreset: PropTypes.string,
  StudyMenuItems: PropTypes.func,
  StudyInstanceUID: PropTypes.string,
  studyRole: PropTypes.oneOf(['current', 'prior', 'sibling']),
};

export { StudyItem };
