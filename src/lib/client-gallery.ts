import type { ObjectRef } from "@serial-workbench/contracts";
import type { GalleryEntry } from "./generated/bindings";
import {
  GALLERY_MAX_COUNT,
  parseClientWindowState,
  readClientWindowState,
  saveClientWindowState,
  type ClientSettingsPort,
} from "./client-settings";
import { settingsErrorCode } from "./settings-sync";

export type { GalleryEntry } from "./generated/bindings";
function sameGalleryIdentity(left: ObjectRef, right: ObjectRef) {
  return (
    left.hostId === right.hostId &&
    left.kind === right.kind &&
    left.id === right.id
  );
}

export function sameGalleryReference(left: ObjectRef, right: ObjectRef) {
  return sameGalleryIdentity(left, right) && left.revision === right.revision;
}

/** A gallery operation merges only its metadata into the existing window state. */
export function createClientGallery(
  port: ClientSettingsPort = {
    read: readClientWindowState,
    save: saveClientWindowState,
  },
) {
  async function readState(signal?: AbortSignal) {
    signal?.throwIfAborted();
    const snapshot = await port.read();
    signal?.throwIfAborted();
    if (snapshot.formatVersion !== "0.1") throw { code: "STORAGE_CORRUPT" };
    return { ...snapshot, state: parseClientWindowState(snapshot.state) };
  }
  async function change(
    edit: (gallery: GalleryEntry[]) => GalleryEntry[],
    signal?: AbortSignal,
  ): Promise<GalleryEntry[]> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const snapshot = await readState(signal);
      const gallery = edit(snapshot.state.gallery);
      if (gallery === snapshot.state.gallery) return gallery;
      if (gallery.length > GALLERY_MAX_COUNT) throw { code: "GALLERY_FULL" };
      const state = parseClientWindowState({ ...snapshot.state, gallery });
      signal?.throwIfAborted();
      try {
        const saved = await port.save(state, snapshot.revision);
        signal?.throwIfAborted();
        return parseClientWindowState(saved.state).gallery;
      } catch (error) {
        if (
          signal?.aborted ||
          settingsErrorCode(error) !== "CONFLICT" ||
          attempt === 2
        )
          throw error;
      }
    }
    throw { code: "CONFLICT" };
  }
  function editEntry(
    entry: GalleryEntry,
    name: string | null,
    signal?: AbortSignal,
  ) {
    return change((gallery) => {
      const current = gallery.find((item) =>
        sameGalleryReference(item.reference, entry.reference),
      );
      if (!current || current.name !== entry.name) throw { code: "CONFLICT" };
      return name === null
        ? gallery.filter((item) => item !== current)
        : gallery.map((item) => (item === current ? { ...item, name } : item));
    }, signal);
  }
  return {
    async read(signal?: AbortSignal) {
      return (await readState(signal)).state.gallery;
    },
    upsert(entry: GalleryEntry, signal?: AbortSignal) {
      return change((gallery) => {
        const current = gallery.find((item) =>
          sameGalleryIdentity(item.reference, entry.reference),
        );
        if (!current) return [...gallery, entry];
        // 重选同一固定版本时保留用户修改过的名称。
        if (sameGalleryReference(current.reference, entry.reference))
          return gallery;
        return gallery.map((item) => (item === current ? entry : item));
      }, signal);
    },
    rename(entry: GalleryEntry, name: string, signal?: AbortSignal) {
      return editEntry(entry, name, signal);
    },
    remove(entry: GalleryEntry, signal?: AbortSignal) {
      return editEntry(entry, null, signal);
    },
  };
}
