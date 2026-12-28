import type { Grid } from "@/utils/grids";

/** the prefix of the sync storage key that holds each grid */
export const GRID_STORAGE_KEY_PREFIX = "grid:";

/** the sync storage key that holds the order of the grids (their IDs) */
export const GRID_ORDER_STORAGE_KEY = "gridOrder";

/**
 * The sync storage key that older versions used to hold every grid in one array.
 * Chrome, Edge and Firefox all limit a single sync item to 8 KB, which all of the grids together had to fit in,
 * so each grid is now saved under its own key and anything left here is migrated
 */
export const LEGACY_GRIDS_STORAGE_KEY = "grids";

/**
 * Returns the sync storage key that holds the grid with the supplied ID
 * @param {string} id the ID of the grid
 * @returns {string} the storage key
 */
export const GetGridStorageKey = (id: string) =>
  `${GRID_STORAGE_KEY_PREFIX}${id}`;

/**
 * Returns `true` if the supplied key is the sync storage key of a grid
 * @param {string} key the storage key
 * @returns {boolean}
 */
export const IsGridStorageKey = (key: string) =>
  key.startsWith(GRID_STORAGE_KEY_PREFIX);

/**
 * Returns `true` if the supplied changed storage key affects the grids: a grid, their order, or the old key that held them all
 * @param {string} key the changed storage key
 * @returns {boolean}
 */
export const IsGridStorageChange = (key: string) =>
  IsGridStorageKey(key) ||
  key === GRID_ORDER_STORAGE_KEY ||
  key === LEGACY_GRIDS_STORAGE_KEY;

/** the grids in sync storage, as they are saved */
interface GridStorageState {
  /** the grids saved under their own keys, by ID */
  grids: Map<string, Partial<Grid>>;
  /** the IDs of the grids in the saved order (which may include IDs of grids that are gone) */
  order: string[];
  /** the grids left in the old single key, if any */
  legacy: Partial<Grid>[];
}

/**
 * Returns the contents of browser sync storage that hold the grids
 * @returns {Promise<GridStorageState>} the grids by ID, their saved order, and any grids left in the old single key
 */
const GetGridStorageState = async (): Promise<GridStorageState> => {
  const items = await browser.storage.sync.get(null);

  const grids = new Map<string, Partial<Grid>>();
  for (const [key, value] of Object.entries(items)) {
    if (!IsGridStorageKey(key) || typeof value !== "object" || value === null) {
      continue;
    }
    // the key is the identity of a grid, so it's the ID even if the saved grid is missing it
    const id = key.slice(GRID_STORAGE_KEY_PREFIX.length);
    grids.set(id, { ...(value as Partial<Grid>), id });
  }

  const storedOrder = items[GRID_ORDER_STORAGE_KEY];
  const order = Array.isArray(storedOrder)
    ? storedOrder.filter((id): id is string => typeof id === "string")
    : [];

  const storedLegacy = items[LEGACY_GRIDS_STORAGE_KEY];
  const legacy = Array.isArray(storedLegacy)
    ? (storedLegacy as Partial<Grid>[])
    : [];

  return { grids, order, legacy };
};

/**
 * Returns the IDs of the grids in `state` in the order they should be listed in: the saved order first,
 * then any grids that were saved without one (sorted by ID, so the list is stable)
 * @param {GridStorageState} state the grids in sync storage
 * @returns {string[]} the ordered grid IDs
 */
const GetOrderedIds = (state: GridStorageState) => {
  const ordered = [...new Set(state.order)].filter((id) => state.grids.has(id));

  // a grid can be saved without a recorded order (for example by an older version, or on another device)
  const unordered = [...state.grids.keys()]
    .filter((id) => !ordered.includes(id))
    .sort();

  return [...ordered, ...unordered];
};

/**
 * Returns all grids from browser sync storage
 * @returns {Promise<Partial<Grid>[]>} the grids in storage, in their saved order
 */
export const GetGridsFromStorage = async (): Promise<Partial<Grid>[]> => {
  const state = await GetGridStorageState();

  const grids = GetOrderedIds(state).map((id) => state.grids.get(id)!);

  // grids still in the old single key that aren't saved under their own key yet (the migration hasn't run,
  // or an older version wrote them after it): the grid saved under its own key wins, since newer versions only write those
  const seen = new Set(grids.map((grid) => grid.id));
  for (const legacyGrid of state.legacy) {
    const id = legacyGrid?.id;
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    grids.push({ ...legacyGrid, id });
  }

  return grids;
};

/**
 * Returns the specified grid (by `id`) from browser sync storage
 * @param {string} id the ID of an existing grid
 * @returns {Promise<Partial<Grid>|undefined>} the grid from storage
 */
export const GetGridFromStorageByID = async (
  id: Grid["id"],
): Promise<Partial<Grid> | undefined> => {
  const { [GetGridStorageKey(id)]: grid } = await browser.storage.sync.get(
    GetGridStorageKey(id),
  );
  if (grid !== undefined && grid !== null) {
    return { ...(grid as Partial<Grid>), id };
  }

  // fall back to every grid, for one that's still only in the old single key
  return (await GetGridsFromStorage()).find((grid) => grid.id === id);
};

/** compares two grids by value, since storage only ever gives back copies of what was saved */
const IsSameGrid = (a: Partial<Grid>, b: Partial<Grid>) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves the supplied grids to browser sync storage, each under its own key: only the grids that changed are written,
 * the keys of grids that are gone are removed, and the order of the grids is saved when it changed
 * @param {Partial<Grid>[]} grids all grids, in the order they should be listed in
 * @param {Partial<Grid>[]} [previousGrids] the grids that were saved before, to work out what changed
 * @returns {Promise<void>} rejects when the browser refuses to save a grid (for example when it's too big for sync storage)
 */
export const SaveGridsToStorage = async (
  grids: Partial<Grid>[],
  previousGrids?: Partial<Grid>[],
): Promise<void> => {
  const previous = previousGrids ?? (await GetGridsFromStorage());

  const previousById = new Map(
    previous
      .filter(
        (grid): grid is Partial<Grid> & { id: string } =>
          typeof grid.id === "string" && grid.id.length > 0,
      )
      .map((grid) => [grid.id, grid]),
  );

  const items: Record<string, unknown> = {};
  const ids: string[] = [];

  for (const grid of grids) {
    const id = grid.id;
    if (typeof id !== "string" || id.length === 0) {
      continue;
    }

    ids.push(id);

    const previous = previousById.get(id);
    if (previous === undefined || !IsSameGrid(previous, grid)) {
      items[GetGridStorageKey(id)] = grid;
    }
  }

  const removedKeys = [...previousById.keys()]
    .filter((id) => !ids.includes(id))
    .map(GetGridStorageKey);

  // the order only has to be saved when grids were added, removed, or moved
  if ([...previousById.keys()].join("\n") !== ids.join("\n")) {
    items[GRID_ORDER_STORAGE_KEY] = ids;
  }

  if (Object.keys(items).length > 0) {
    await browser.storage.sync.set(items);
  }

  if (removedKeys.length > 0) {
    await browser.storage.sync.remove(removedKeys);
  }
};

/**
 * Moves any grids saved in the old single key to their own keys (merging by ID, keeping the grid that's already saved),
 * verifies they all saved, and only then removes the old key.
 * Runs on every update and whenever the old key changes, so grids written by a version that's still using it are picked up.
 * @returns {Promise<boolean>} whether any grid had to be migrated
 */
export const MigrateLegacyGrids = async (): Promise<boolean> => {
  const { [LEGACY_GRIDS_STORAGE_KEY]: legacy } = await browser.storage.sync.get(
    LEGACY_GRIDS_STORAGE_KEY,
  );

  if (!Array.isArray(legacy)) {
    return false;
  }

  const state = await GetGridStorageState();
  const ids = GetOrderedIds(state);
  const items: Record<string, unknown> = {};

  for (const legacyGrid of state.legacy) {
    const id = legacyGrid?.id;
    if (typeof id !== "string" || id.length === 0) {
      continue;
    }

    // a grid that's already saved under its own key is newer than this copy of it
    if (state.grids.has(id) || items[GetGridStorageKey(id)] !== undefined) {
      continue;
    }

    items[GetGridStorageKey(id)] = { ...legacyGrid, id };
    ids.push(id);
  }

  if (Object.keys(items).length > 0) {
    await browser.storage.sync.set(items);

    // the old key is only removed once every grid is confirmed to be saved under its own key
    const saved = await browser.storage.sync.get(Object.keys(items));
    const missing = Object.keys(items).filter(
      (key) => saved[key] === undefined,
    );
    if (missing.length > 0) {
      throw new Error(
        `Failed to save ${missing.length} of ${Object.keys(items).length} grids to their own storage keys`,
      );
    }

    await browser.storage.sync.set({ [GRID_ORDER_STORAGE_KEY]: ids });
  }

  await browser.storage.sync.remove(LEGACY_GRIDS_STORAGE_KEY);

  return Object.keys(items).length > 0;
};
