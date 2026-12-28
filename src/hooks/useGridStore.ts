import * as React from "react";

import type { Browser } from "wxt/browser";

import type { Grid } from "@/utils/grids";
import {
  GetGridsFromStorage,
  IsGridStorageChange,
  MigrateLegacyGrids,
  SaveGridsToStorage,
} from "@/utils/grids/storage";

export type GridUpdater = (grids: Partial<Grid>[]) => Partial<Grid>[];

/**
 * Returns all grids from browser sync storage, and a function to save changes to them.
 * Each grid is saved under its own key, so the state is loaded from (and kept in sync with) all of those keys.
 * @returns {[Partial<Grid>[], (updater: Partial<Grid>[]|GridUpdater) => void, string|undefined]} the grids in their saved order,
 *   a function to save a new list of grids, and the error from the last read or write that failed
 */
export const useGridStore = (): [
  Partial<Grid>[],
  (updater: Partial<Grid>[] | GridUpdater) => void,
  string | undefined,
] => {
  const [grids, setGrids] = React.useState<Partial<Grid>[]>([]);
  const [error, setError] = React.useState<string | undefined>();

  // the grids as they were last loaded from or saved to storage, to work out what changed
  const saved = React.useRef<Partial<Grid>[]>([]);

  const load = React.useCallback(async () => {
    try {
      // pick up any grids an older version left in the old single key, so they can be edited and deleted like the rest
      await MigrateLegacyGrids();

      const stored = await GetGridsFromStorage();

      // only re-render when the grids really changed, so a page that's editing one isn't reset by its own save
      if (JSON.stringify(stored) !== JSON.stringify(saved.current)) {
        saved.current = stored;
        setGrids(stored);
      }
    } catch (loadError) {
      setError(String(loadError));
    }
  }, []);

  React.useEffect(() => {
    load();

    const onStorageChanged = (
      changes: Record<string, Browser.storage.StorageChange>,
      area: string,
    ) => {
      if (area === "sync" && Object.keys(changes).some(IsGridStorageChange)) {
        load();
      }
    };

    browser.storage.onChanged.addListener(onStorageChanged);
    return () => browser.storage.onChanged.removeListener(onStorageChanged);
  }, [load]);

  const set = React.useCallback((updater: Partial<Grid>[] | GridUpdater) => {
    const previous = saved.current;
    const next = typeof updater === "function" ? updater(previous) : updater;

    saved.current = next;
    setGrids(next);
    setError(undefined);

    SaveGridsToStorage(next, previous).catch((saveError) => {
      // put the grids back so the page (and the popup) don't show a grid that couldn't be saved
      saved.current = previous;
      setGrids(previous);
      setError(String(saveError));
    });
  }, []);

  return [grids, set, error];
};

export default useGridStore;
