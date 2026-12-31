/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108): this document's "Compare this finding", over the live
 * viewer, and since PR 2 (F110) how its panes roll together. Handed to the reading dock at registration
 * (session.ts setReadingCompare), which loads without it.
 */
import { DicomMetadataStore } from '@ohif/core';
import { askComparison, comparisonEnded, offerComparison } from '../arrange/comparison';
import { releaseLateHold } from '../arrange/lateArrivals';
import { setComparedPrior } from '../priors/roleRegistry';
import { loadStudySeries, setComparedSwitch, setComparisonEnded } from '../priors/selectPrior';
import { askLink, endCompared, linksOnScreen, offerLinks, subscribeLinks } from '../sync/paneLink';
import { createComparePair } from './comparePair';
import { offerSeriesSearch } from './seriesSearch';
import { currentReadingDock, readingViewerServices, type ReadingCompare } from './session';
import type { ViewerServices } from './viewerPlace';

// Another prior picked on a pane of the comparison is that comparison's.
setComparedSwitch(study => currentReadingDock()?.comparePrior(study) === true);
setComparisonEnded(comparisonEnded);

export const readingCompare: ReadingCompare = {
  comparePair: createComparePair(
    () => readingViewerServices() as unknown as ViewerServices | null,
    window,
    {
      load: loadStudySeries,
      loaded: study =>
        (DicomMetadataStore.getStudy(study) as { isLoaded?: boolean } | undefined)?.isLoaded ===
        true,
    }
  ),
  comparedPrior: study => {
    setComparedPrior(study);
    if (!study) {
      endCompared();
    }
  },
  // a layout that waited for the comparison (images that arrived meanwhile) may go up
  compareEnded: releaseLateHold,
  paneLinks: { offer: offerLinks, ask: askLink, now: linksOnScreen, watch: subscribeLinks },
  // PR 3: End compare, and the series list's search
  chrome: {
    offer: on => {
      offerComparison(on);
      offerSeriesSearch(on);
    },
    comparison: askComparison,
  },
};
