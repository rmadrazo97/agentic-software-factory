/* Generated from schemas/asf.dev/v1alpha1/lock.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * .factory/factory.lock, written by `factory install`, never edited by hand. One entry per pack. Spec: docs/factory-as-code/README.md#packs.
 */
export interface FactoryLock {
  lockVersion: 1;
  /**
   * Pack alias (as in factory.yaml) -> pinned source.
   */
  packs: {
    [k: string]: LockedPack;
  };
}
export interface LockedPack {
  git: string;
  /**
   * The ref from factory.yaml: a tag vX.Y.Z or a full commit SHA.
   */
  ref: string;
  /**
   * The exact commit the ref resolved to.
   */
  commit: string;
  /**
   * Hash of the pack's file tree.
   */
  contentHash: string;
  /**
   * AU-11: the pack's folder inside the repository, as in factory.yaml; the content hash covers that subtree only. Absent: the repository root.
   */
  path?: string;
}
