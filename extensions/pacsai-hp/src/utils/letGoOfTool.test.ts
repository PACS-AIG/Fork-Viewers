/**
 * Rev 11 milestone 19: a measurement half drawn, given up, over the library's own LengthTool states. Invented.
 */
const mockTarget = new EventTarget();
const mockState = { isInteractingWithTool: true };
const mockRemove = jest.fn();
const mockCancel = jest.fn();
jest.mock(
  '@cornerstonejs/core',
  () => ({
    get eventTarget() {
      return mockTarget;
    },
    getEnabledElements: () => ['a', 'b'].map(element => ({ viewport: { element } })),
  }),
  { virtual: true }
);
jest.mock(
  '@cornerstonejs/tools',
  () => ({
    get state() {
      return mockState;
    },
    Enums: { Events: { ANNOTATION_COMPLETED: 'completed' } },
    annotation: { state: { removeAnnotation: (uid: string) => mockRemove(uid) } },
    cancelActiveManipulations: (element: string) => mockCancel(element),
  }),
  { virtual: true }
);

import letGoOfTool, { isToolInUse } from './letGoOfTool';

const completed = (annotationUID: string) =>
  mockTarget.dispatchEvent(
    new CustomEvent('completed', { detail: { annotation: { annotationUID } } })
  );

beforeEach(() => {
  mockRemove.mockClear();
  mockCancel.mockReset();
  mockState.isInteractingWithTool = true;
});

it('takes a new line out, wherever it was let go', () => {
  mockCancel.mockImplementation(element => element === 'b' && completed('new'));
  letGoOfTool();
  expect(mockCancel.mock.calls).toEqual([['a'], ['b']]);
  expect(mockRemove.mock.calls).toEqual([['new']]);
});
it('leaves a line that was being changed, and one finished later', () => {
  mockCancel.mockReturnValue('there before');
  letGoOfTool();
  completed('drawn since');
  expect(mockRemove).not.toHaveBeenCalled();
});
it('does nothing with no tool in use', () => {
  mockState.isInteractingWithTool = false;
  expect(isToolInUse()).toBe(false);
  letGoOfTool();
  expect(mockCancel).not.toHaveBeenCalled();
});
