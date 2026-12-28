import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { type Grid, GetGridConfig, GetMatrixFromText } from "@/utils/grids";
import {
  GetGridFromStorageByID,
  GetGridStorageKey,
  GetGridsFromStorage,
  GRID_ORDER_STORAGE_KEY,
  IsGridStorageChange,
  IsGridStorageKey,
  LEGACY_GRIDS_STORAGE_KEY,
  MigrateLegacyGrids,
  SaveGridsToStorage,
} from "@/utils/grids/storage";
import { SETTINGS_STORAGE_KEY } from "@/utils/settings";

const grid = (id: string, title = `${id} grid`): Grid => ({
  id,
  title,
  type: "entrust",
  matrix: GetMatrixFromText(
    readFileSync("resources/test-grids/Entrust.csv", "utf-8"),
    GetGridConfig({ type: "entrust" }),
  ),
});

const keysInStorage = async () =>
  Object.keys(await fakeBrowser.storage.sync.get(null)).sort();

const idsInStorage = async () =>
  (await GetGridsFromStorage()).map(({ id }) => id);

describe("grid storage keys", () => {
  it("puts each grid under its own key", () => {
    expect(GetGridStorageKey("abc")).toBe("grid:abc");
    expect(IsGridStorageKey("grid:abc")).toBe(true);
    expect(IsGridStorageKey(GRID_ORDER_STORAGE_KEY)).toBe(false);
  });

  it("knows which changed keys affect the grids", () => {
    expect(IsGridStorageChange("grid:abc")).toBe(true);
    expect(IsGridStorageChange(GRID_ORDER_STORAGE_KEY)).toBe(true);
    expect(IsGridStorageChange(LEGACY_GRIDS_STORAGE_KEY)).toBe(true);
    expect(IsGridStorageChange(SETTINGS_STORAGE_KEY)).toBe(false);
  });
});

describe("GetGridsFromStorage", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("returns nothing when there are no grids", async () => {
    expect(await GetGridsFromStorage()).toEqual([]);
  });

  it("reads each grid from its own key, in the saved order", async () => {
    await fakeBrowser.storage.sync.set({
      "grid:first": grid("first"),
      "grid:second": grid("second"),
      [GRID_ORDER_STORAGE_KEY]: ["second", "first"],
    });

    expect(await GetGridsFromStorage()).toEqual([
      grid("second"),
      grid("first"),
    ]);
  });

  it("lists grids saved without an order after the grids that have one", async () => {
    await fakeBrowser.storage.sync.set({
      "grid:zed": grid("zed"),
      "grid:abc": grid("abc"),
      "grid:nop": grid("nop"),
      [GRID_ORDER_STORAGE_KEY]: ["nop"],
    });

    expect(await idsInStorage()).toEqual(["nop", "abc", "zed"]);
  });

  it("skips IDs in the saved order that have no grid", async () => {
    await fakeBrowser.storage.sync.set({
      "grid:first": grid("first"),
      [GRID_ORDER_STORAGE_KEY]: ["gone", "first"],
    });

    expect(await idsInStorage()).toEqual(["first"]);
  });

  it("leaves the other sync storage keys alone", async () => {
    await fakeBrowser.storage.sync.set({
      [SETTINGS_STORAGE_KEY]: { autoSubmitForm: true },
      [GRID_ORDER_STORAGE_KEY]: ["not a grid"],
    });

    expect(await GetGridsFromStorage()).toEqual([]);
  });

  it("includes grids still saved in the old single key", async () => {
    await fakeBrowser.storage.sync.set({
      [LEGACY_GRIDS_STORAGE_KEY]: [grid("first"), grid("second")],
    });

    expect(await idsInStorage()).toEqual(["first", "second"]);
  });

  it("keeps the grid saved under its own key over the same grid in the old single key", async () => {
    await fakeBrowser.storage.sync.set({
      "grid:first": grid("first", "newer title"),
      [LEGACY_GRIDS_STORAGE_KEY]: [
        grid("first", "older title"),
        grid("second"),
      ],
    });

    const grids = await GetGridsFromStorage();

    expect(grids.map(({ id }) => id)).toEqual(["first", "second"]);
    expect(grids[0]!.title).toBe("newer title");
  });
});

describe("GetGridFromStorageByID", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("reads the grid from its own key", async () => {
    await fakeBrowser.storage.sync.set({ "grid:first": grid("first") });

    expect(await GetGridFromStorageByID("first")).toEqual(grid("first"));
  });

  it("finds a grid that's still only in the old single key", async () => {
    await fakeBrowser.storage.sync.set({
      [LEGACY_GRIDS_STORAGE_KEY]: [grid("first")],
    });

    expect(await GetGridFromStorageByID("first")).toEqual(grid("first"));
  });

  it("returns nothing for a grid that doesn't exist", async () => {
    await fakeBrowser.storage.sync.set({ "grid:first": grid("first") });

    expect(await GetGridFromStorageByID("second")).toBeUndefined();
  });
});

describe("SaveGridsToStorage", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves each grid under its own key, and their order under its own key", async () => {
    await SaveGridsToStorage([grid("first"), grid("second")]);

    expect(await keysInStorage()).toEqual([
      "grid:first",
      "grid:second",
      GRID_ORDER_STORAGE_KEY,
    ]);
    expect(await fakeBrowser.storage.sync.get("grid:first")).toEqual({
      "grid:first": grid("first"),
    });
    expect(await idsInStorage()).toEqual(["first", "second"]);
  });

  it("only writes the grid that changed", async () => {
    await SaveGridsToStorage([grid("first"), grid("second")]);

    const set = vi.spyOn(fakeBrowser.storage.sync, "set");
    await SaveGridsToStorage([
      grid("first"),
      grid("second", "renamed second grid"),
    ]);

    expect(set).toHaveBeenCalledTimes(1);
    expect(Object.keys(set.mock.calls[0]![0])).toEqual(["grid:second"]);
    expect((await GetGridsFromStorage())[1]!.title).toBe("renamed second grid");
  });

  it("writes nothing when no grid changed", async () => {
    const grids = [grid("first"), grid("second")];
    await SaveGridsToStorage(grids);

    const set = vi.spyOn(fakeBrowser.storage.sync, "set");
    const remove = vi.spyOn(fakeBrowser.storage.sync, "remove");
    await SaveGridsToStorage(grids.map((one) => ({ ...one })));

    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("removes the key of a grid that's gone, and takes it out of the order", async () => {
    await SaveGridsToStorage([grid("first"), grid("second")]);

    await SaveGridsToStorage([grid("first")]);

    expect(await keysInStorage()).toEqual([
      "grid:first",
      GRID_ORDER_STORAGE_KEY,
    ]);
    expect(await fakeBrowser.storage.sync.get(GRID_ORDER_STORAGE_KEY)).toEqual({
      [GRID_ORDER_STORAGE_KEY]: ["first"],
    });
  });

  it("saves a new order without rewriting the grids", async () => {
    await SaveGridsToStorage([grid("first"), grid("second")]);

    const set = vi.spyOn(fakeBrowser.storage.sync, "set");
    await SaveGridsToStorage([grid("second"), grid("first")]);

    expect(set).toHaveBeenCalledTimes(1);
    expect(Object.keys(set.mock.calls[0]![0])).toEqual([
      GRID_ORDER_STORAGE_KEY,
    ]);
    expect(await idsInStorage()).toEqual(["second", "first"]);
  });

  it("leaves the other sync storage keys alone", async () => {
    await fakeBrowser.storage.sync.set({
      [SETTINGS_STORAGE_KEY]: { autoSubmitForm: true },
    });

    await SaveGridsToStorage([grid("first")]);

    expect(await fakeBrowser.storage.sync.get(SETTINGS_STORAGE_KEY)).toEqual({
      [SETTINGS_STORAGE_KEY]: { autoSubmitForm: true },
    });
  });

  it("ignores grids without an ID", async () => {
    await SaveGridsToStorage([{ title: "no ID" }]);

    expect(await keysInStorage()).toEqual([]);
  });

  it("rejects when the browser won't save a grid", async () => {
    vi.spyOn(fakeBrowser.storage.sync, "set").mockRejectedValue(
      new Error("QUOTA_BYTES_PER_ITEM quota exceeded"),
    );

    await expect(SaveGridsToStorage([grid("first")])).rejects.toThrow(
      "QUOTA_BYTES_PER_ITEM",
    );
  });
});

describe("MigrateLegacyGrids", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does nothing when there's nothing in the old single key", async () => {
    await fakeBrowser.storage.sync.set({ "grid:first": grid("first") });

    const set = vi.spyOn(fakeBrowser.storage.sync, "set");

    expect(await MigrateLegacyGrids()).toBe(false);
    expect(set).not.toHaveBeenCalled();
    expect(await idsInStorage()).toEqual(["first"]);
  });

  it("saves each grid from the old single key under its own key, in the old order", async () => {
    await fakeBrowser.storage.sync.set({
      [LEGACY_GRIDS_STORAGE_KEY]: [grid("first"), grid("second")],
    });

    expect(await MigrateLegacyGrids()).toBe(true);

    expect(await keysInStorage()).toEqual([
      "grid:first",
      "grid:second",
      GRID_ORDER_STORAGE_KEY,
    ]);
    expect(await idsInStorage()).toEqual(["first", "second"]);
  });

  it("keeps the grid that's already saved under its own key, and adds the ones that aren't", async () => {
    await fakeBrowser.storage.sync.set({
      "grid:first": grid("first", "newer title"),
      [LEGACY_GRIDS_STORAGE_KEY]: [
        grid("first", "older title"),
        grid("second"),
      ],
    });

    await MigrateLegacyGrids();

    const grids = await GetGridsFromStorage();
    expect(grids.map(({ id }) => id)).toEqual(["first", "second"]);
    expect(grids[0]!.title).toBe("newer title");
    expect(await keysInStorage()).not.toContain(LEGACY_GRIDS_STORAGE_KEY);
  });

  it("adds migrated grids after the ones already saved under their own key", async () => {
    await fakeBrowser.storage.sync.set({
      "grid:first": grid("first"),
      [GRID_ORDER_STORAGE_KEY]: ["first"],
      [LEGACY_GRIDS_STORAGE_KEY]: [grid("second")],
    });

    await MigrateLegacyGrids();

    expect(await idsInStorage()).toEqual(["first", "second"]);
  });

  it("keeps the old single key when the grids aren't all saved", async () => {
    await fakeBrowser.storage.sync.set({
      [LEGACY_GRIDS_STORAGE_KEY]: [grid("first"), grid("second")],
    });
    // a save that stores nothing, the way a browser refuses a save that goes over its quota
    vi.spyOn(fakeBrowser.storage.sync, "set").mockResolvedValue(undefined);

    await expect(MigrateLegacyGrids()).rejects.toThrow("2");

    expect(await keysInStorage()).toEqual([LEGACY_GRIDS_STORAGE_KEY]);
  });

  it("removes an empty old single key", async () => {
    await fakeBrowser.storage.sync.set({ [LEGACY_GRIDS_STORAGE_KEY]: [] });

    expect(await MigrateLegacyGrids()).toBe(false);

    expect(await keysInStorage()).toEqual([]);
  });

  it("doesn't migrate a grid twice when the old single key is written again", async () => {
    await fakeBrowser.storage.sync.set({
      [LEGACY_GRIDS_STORAGE_KEY]: [grid("first")],
    });
    await MigrateLegacyGrids();

    // an older version on another computer still saves every grid in one array
    await fakeBrowser.storage.sync.set({
      [LEGACY_GRIDS_STORAGE_KEY]: [
        grid("first", "older title"),
        grid("second"),
      ],
    });
    await MigrateLegacyGrids();

    const grids = await GetGridsFromStorage();
    expect(grids.map(({ id }) => id)).toEqual(["first", "second"]);
    expect(grids[0]!.title).toBe("first grid");
    expect(await keysInStorage()).toEqual([
      "grid:first",
      "grid:second",
      GRID_ORDER_STORAGE_KEY,
    ]);
  });
});
