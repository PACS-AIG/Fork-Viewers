/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): "Image Slice Sync" of the More tools menu, in the reading window. Between
 * two exams it lit up and did nothing (cornerstone asks for the image by its number where its name is needed), beside a
 * link that is always on. There it is that link now, as the panes' marks and Alt+L are; between two series of one exam it
 * is what it was. By one name, while the app offers linked scrolling.
 */
import { linksOffered, linksOnScreen, subscribeLinks } from '../sync/paneLink';

const MENU = 'MoreTools';
const ITEM = 'ImageSliceSync';
export const LINK_COMMAND = 'toggleImageLink';
export const LINK_EVALUATOR = 'evaluate.pacsai.imageLink';

interface Item {
  id: string;
  commands?: unknown;
  evaluate?: unknown;
  [k: string]: unknown;
}
interface Menu {
  id: string;
  props?: { items?: Item[]; [k: string]: unknown };
  [k: string]: unknown;
}
interface Toolbar {
  getButton: (id: string) => Menu | undefined;
  addButtons: (buttons: Menu[], replace?: boolean) => void;
  refreshToolbarState: (props: { viewportId?: string }) => void;
}

const isOurs = (item: Item) =>
  (item.commands as { commandName?: string } | undefined)?.commandName === LINK_COMMAND;
/** The menu with that item as the panes' link. */
export function withLinkTool(menu: Menu): Menu {
  const items = menu.props?.items?.map(item =>
    item.id === ITEM && !isOurs(item)
      ? {
          ...item,
          label: 'Link the images',
          tooltip: 'Roll the two together, or each alone',
          commands: { commandName: LINK_COMMAND, commandOptions: { type: 'imageSlice' } },
          evaluate: [
            'evaluate.cornerstone.synchronizer',
            LINK_EVALUATOR,
            {
              name: 'evaluate.viewport.supported',
              unsupportedViewportTypes: ['video', 'volume3d'],
            },
          ],
        }
      : item
  );
  return { ...menu, props: { ...menu.props, items } };
}

/** While the mode is up: the item is the link once that is offered, and lit as the link is. Ends with what it returns. */
export function watchLinkTool(
  toolbar: Toolbar,
  activeViewportId: () => string | undefined
): () => void {
  let lit = linksOnScreen();
  const follow = () => {
    const menu = linksOffered() ? toolbar.getButton(MENU) : undefined;
    if (menu?.props?.items?.some(item => item.id === ITEM && !isOurs(item))) {
      toolbar.addButtons([withLinkTool(menu)], true);
    }
    const now = linksOnScreen();
    if (menu && now !== lit) {
      lit = now;
      toolbar.refreshToolbarState({ viewportId: activeViewportId() });
    }
  };
  follow();
  return subscribeLinks(follow);
}
